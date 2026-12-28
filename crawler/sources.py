"""新聞來源：每個來源一支 adapter，負責「列出最近的文章」跟「抓一篇文章的內文」。

為什麼只有三立跟 NOWnews（2026-11-04 查過各家 robots.txt）：
- 聯合新聞網：robots.txt 明寫內容不得用於 LLM／AI，也不得商業使用 → 不收
- 自由時報、中時新聞網：robots.txt 封鎖 ClaudeBot / anthropic-ai → 不收
- ETtoday：用 RSL 授權，AI 使用要付費 → 先不收
- 三立新聞網：robots.txt 明確允許 ClaudeBot → 收
- NOWnews：沒有限制 AI，只擋了幾個不相干的路徑 → 收
2026-11-12 加了兩個特賣會來源（celine：「哪裡有特賣會」也要收）：
- 台北世貿中心展覽行事曆：沒有 robots.txt（不限制）、官方場館資料 → 收，只挑一般人會去的消費展
- Accupass 活動通：robots.txt 允許；服務條款沒禁止爬蟲，但不得重製內容 → 只取活動名稱、日期、地點這些事實，
  每筆連回原頁，一天看一次，不存原文
- 不收：新光三越（隱私權政策第十條明文禁止爬蟲、AI 擷取）、PTT／Dcard／Facebook（擋 AI 或要登入）
2026-12-28 加了百貨、美妝、親子的官方活動頁，見 crawler/official.py。
之後要加來源，先看它的 robots.txt 跟使用條款，再寫在這裡。

抓取禮節（照壽星日 scraper.py 的做法）：每次請求前用 robots.txt 檢查、
同一個網域兩次請求之間至少隔 REQUEST_DELAY 秒、User-Agent 寫清楚是誰。
"""

from __future__ import annotations

import re
import time
import urllib.robotparser
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

USER_AGENT = "tw-deals-bot/0.1 (+https://github.com/afortunadofu-bot/tw-deals)"
REQUEST_DELAY = 3.0
TIMEOUT = 20


@dataclass
class Article:
    source: str
    url: str
    title: str
    published: str | None = None   # ISO 8601，抓不到就 None
    body: str = ""


class Fetcher:
    """所有 HTTP 請求都走這裡：robots.txt 檢查＋同網域節流。測試時換成假的。"""

    def __init__(self, session: requests.Session | None = None, delay: float = REQUEST_DELAY):
        self.s = session or requests.Session()
        self.s.headers["User-Agent"] = USER_AGENT
        self.delay = delay
        self._robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self._last: dict[str, float] = {}

    def allowed(self, url: str) -> bool:
        host = urlparse(url).scheme + "://" + urlparse(url).netloc
        if host not in self._robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                r = self.s.get(host + "/robots.txt", timeout=TIMEOUT)
                rp.parse(r.text.splitlines() if r.ok else [])
            except requests.RequestException:
                rp = None   # 讀不到 robots.txt 就當作不准抓，保守一點
            self._robots[host] = rp
        rp = self._robots[host]
        return bool(rp and rp.can_fetch(USER_AGENT, url))

    def get(self, url: str) -> str:
        if not self.allowed(url):
            raise PermissionError(f"robots.txt 不允許抓：{url}")
        host = urlparse(url).netloc
        wait = self._last.get(host, 0) + self.delay - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        r = self.s.get(url, timeout=TIMEOUT)
        self._last[host] = time.monotonic()
        r.raise_for_status()
        r.encoding = r.encoding if r.encoding and r.encoding.lower() != "iso-8859-1" else "utf-8"
        return r.text


def _clean(text: str) -> str:
    text = re.sub(r"我是廣告\s*請繼續往下閱讀", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _meta(soup: BeautifulSoup, prop: str) -> str | None:
    tag = soup.find("meta", attrs={"property": prop}) or soup.find("meta", attrs={"name": prop})
    return tag.get("content") if tag else None


class Source:
    name = ""
    tier = 2            # 1 官方 2 新聞媒體 3 部落格 4 社群
    official = False    # 店家自己的活動頁（crawler/official.py）
    model = None        # 這個來源固定用哪個模型；None＝照預設
    max_per_run = None  # 每次最多整理幾篇；None＝跟大家共用 --limit
    need_store_word = True   # prefilter 要不要求標題有店家／吃的字眼（見 prefilter.looks_like_deal）
    body_selector = ""

    def list_articles(self, f: Fetcher) -> list[Article]:
        raise NotImplementedError

    def wants(self, title: str) -> bool:
        """這篇要不要送去給 AI。新聞來源用 prefilter 的關鍵字；特賣會來源各自覆寫。"""
        from .prefilter import looks_like_deal
        return looks_like_deal(title, self.need_store_word)

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        soup = BeautifulSoup(f.get(art.url), "lxml")
        el = soup.select_one(self.body_selector)
        if el is None:
            raise ValueError(f"{self.name} 找不到內文（{self.body_selector}），網頁版型可能改了：{art.url}")
        for junk in el.select("script, style, iframe, figure, .ad, [class*=ad-]"):
            junk.decompose()
        art.body = _clean(el.get_text(" "))
        if not art.title:   # --url 指定文章時沒有標題，從網頁拿
            art.title = re.sub(r"\s*\|.*$", "", _meta(soup, "og:title") or "").strip()
        art.published = art.published or _meta(soup, "article:published_time")
        return art


class NowNews(Source):
    """NOWnews「生活消費」分類頁，一頁大約 18～21 篇，超商、咖啡、速食的優惠新聞大多在這裡。
    2026-11-10 起看前 3 頁（之前只看第 1 頁，三天內的文章會漏掉一半）；整個分類都是消費新聞，
    所以標題有優惠字眼就收，不用另外有店家字眼。"""
    name = "nownews"
    list_url = "https://www.nownews.com/cat/life/smart-life/"
    pages = 3
    need_store_word = False
    body_selector = "#articleContent"

    def list_articles(self, f: Fetcher) -> list[Article]:
        seen, out = set(), []
        for n in range(1, self.pages + 1):
            url = self.list_url if n == 1 else f"{self.list_url}page/{n}/"
            try:
                html = f.get(url)
            except Exception:
                if n == 1:
                    raise          # 第 1 頁讀不到才算這個來源壞了；後面幾頁讀不到就算了
                break
            self._collect(BeautifulSoup(html, "lxml"), seen, out)
        return out

    def _collect(self, soup, seen: set, out: list) -> None:
        for a in soup.select('a[href*="/news/"]'):
            url = a.get("href", "").split("?")[0]
            if not re.fullmatch(r"https://www\.nownews\.com/news/\d+", url) or url in seen:
                continue
            # 標題在 <h3>，連結文字後面還接著摘要或日期；只取 h3，沒有才退回整段文字
            h = a.find(["h3", "h2"])
            title = _clean(h.get_text(" ") if h else a.get_text(" "))
            if title:
                seen.add(url)
                out.append(Article(self.name, url, title))


class Setn(Source):
    """三立新聞網沒有獨立的優惠分類，改讀 Google News sitemap（最近兩天全站約 500 篇，
    有標題、發布時間、關鍵字），交給 prefilter 用關鍵字挑出優惠新聞。"""
    name = "setn"
    list_url = "https://www.setn.com/sitemapGoogleNews.xml"
    body_selector = "#newsContent"

    def list_articles(self, f: Fetcher) -> list[Article]:
        soup = BeautifulSoup(f.get(self.list_url), "xml")
        out = []
        for u in soup.find_all("url"):
            loc, title = u.find("loc"), u.find("title")
            if not loc or not title:
                continue
            kw = u.find("keywords")
            pub = u.find("publication_date")
            t = _clean(title.get_text())
            if kw and kw.get_text().strip():
                t = f"{t}（{_clean(kw.get_text())}）"   # 關鍵字一起給 prefilter 看
            out.append(Article(self.name, loc.get_text().strip(), t, pub.get_text().strip() if pub else None))
        return out


# 消費展：一般人會去、現場會賣東西的展（商業展、產業展不收）
CONSUMER_EXPO = re.compile(r"旅展|旅遊|家具|傢俱|家電|電器|影音|嬰|孕|婦幼|兒童|親子|美容|美妝|保養|美甲|寵物|貓|狗|食品|美食|"
                           r"年貨|咖啡|茶|酒|書展|動漫|電玩|戶外用品|露營|攝影|文具|禮品|手作|居家|寢具|名床|特賣|展售|採購節")
VENUE_ADDR = {"世貿一館": "台北世貿一館（台北市信義路五段 5 號）", "南港": "南港展覽館（台北市南港區經貿二路 1 號）"}


class Twtc(Source):
    """台北世貿中心的展覽行事曆（世貿一館、南港展覽館都在這張表）。一列一個展：日期、名稱、主辦、館別。
    只挑消費展，一個展送 AI 一次（看過就記起來）；已經結束的不送。內頁只有日期、時間、館別、主辦這些事實。"""
    name = "twtc"
    tier = 1
    list_url = "https://www.twtc.com.tw/exhibition?p=home"

    def list_articles(self, f: Fetcher) -> list[Article]:
        soup = BeautifulSoup(f.get(self.list_url), "lxml")
        today = datetime.now().date()
        out = []
        for tr in soup.select("table tr"):
            tds = tr.find_all("td")
            more = tr.find("a", href=re.compile(r"exhibition_more\.aspx"))
            if len(tds) < 5 or not more:
                continue
            m = re.findall(r"(\d{1,2})/(\d{1,2})", tds[0].get_text())
            if m:
                mm, dd = map(int, m[-1])
                try:
                    end = datetime(today.year, mm, dd).date()
                except ValueError:
                    end = today
                if (today - end).days > 180:      # 12 月看到明年 1 月的展：算明年
                    end = end.replace(year=today.year + 1)
                if end < today:
                    continue
            name = _clean(tds[1].find("a").get_text(" ") if tds[1].find("a") else tds[1].get_text(" "))
            hall = _clean(tds[4].get_text(" "))
            url = "https://www.twtc.com.tw/" + more["href"].lstrip("./")
            out.append(Article(self.name, url, f"{name}（{hall}，{_clean(tds[0].get_text())}）"))
        return out

    def wants(self, title: str) -> bool:
        return bool(CONSUMER_EXPO.search(title))

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        soup = BeautifulSoup(f.get(art.url), "lxml")
        lines = [x for x in (_clean(s) for s in soup.get_text("\n").split("\n")) if x]
        keep = []
        for i, x in enumerate(lines):
            if re.match(r"(主辦單位|展出日期|展出時間|入場|票價|展覽館別|館別)", x) or "館" in x and len(x) < 12:
                keep.append(x + (" " + lines[i + 1] if i + 1 < len(lines) and x.endswith("：") else ""))
        hall = next((v for k, v in VENUE_ADDR.items() if k in art.title), "台北世貿中心")
        art.body = (f"（來源：台北世貿中心展覽行事曆。這是消費展，現場有展售。）\n展覽：{art.title}\n地點：{hall}\n" + "\n".join(keep[:12]))
        return art


class Accupass(Source):
    """Accupass 活動通：搜「特賣」「開倉」「清倉」這些字，只收標題像特賣會的活動。
    內文只用網頁裡給搜尋引擎看的結構化資料（schema.org Event）：名稱、起訖時間、地點、說明，已經結束的跳過。"""
    name = "accupass"
    tier = 1
    list_url = "https://www.accupass.com/search"
    keywords = ("特賣", "特賣會", "開倉", "清倉", "出清", "員購")
    per_keyword = 12
    SALE = re.compile(r"特賣|開倉|清倉|出清|員購|倉庫|暢貨|拍賣")

    def list_articles(self, f: Fetcher) -> list[Article]:
        from urllib.parse import quote
        seen, out = set(), []
        for kw in self.keywords:
            soup = BeautifulSoup(f.get(f"{self.list_url}?q={quote(kw)}"), "lxml")
            n = 0
            for a in soup.select('a[href^="/event/"]'):
                m = re.match(r"/event/(\d+)", a.get("href", ""))
                img = a.find("img", alt=re.compile(r"^event-banner-"))
                if not m or not img or m.group(1) in seen:
                    continue
                seen.add(m.group(1))
                out.append(Article(self.name, f"https://www.accupass.com/event/{m.group(1)}", img["alt"].replace("event-banner-", "", 1).strip()))
                n += 1
                if n >= self.per_keyword:
                    break
        return out

    def wants(self, title: str) -> bool:
        return bool(self.SALE.search(title))

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        import json
        soup = BeautifulSoup(f.get(art.url), "lxml")
        ev = None
        for s in soup.find_all("script", type="application/ld+json"):
            try:
                d = json.loads(s.string or "", strict=False)   # 說明裡偶爾有沒跳脫的換行
            except ValueError:
                continue
            if isinstance(d, dict) and d.get("@type") == "Event":
                ev = d
                break
        if not ev:
            raise ValueError(f"accupass 找不到活動資料，網頁版型可能改了：{art.url}")
        end = parse_iso(ev.get("endDate"))
        if end and end.date() < datetime.now(end.tzinfo).date():
            art.body = ""          # 已經結束：不送 AI
            return art
        loc = ev.get("location") or {}
        place = " ".join(x for x in (loc.get("name"), loc.get("address") if isinstance(loc.get("address"), str) else "") if x)
        art.title = art.title or ev.get("name", "")
        art.published = (ev.get("startDate") or "")[:10] or None
        art.body = (f"（來源：Accupass 活動通的活動頁）\n活動：{ev.get('name', '')}\n開始：{ev.get('startDate', '')}\n結束：{ev.get('endDate', '')}\n"
                    f"地點：{place}\n主辦：{(ev.get('organizer') or {}).get('name', '')}\n說明：{_clean(str(ev.get('description', '')))[:1500]}")
        return art


SOURCES: dict[str, Source] = {s.name: s for s in (NowNews(), Setn(), Twtc(), Accupass())}


def parse_iso(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
