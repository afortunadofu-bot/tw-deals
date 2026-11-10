"""新聞來源：每個來源一支 adapter，負責「列出最近的文章」跟「抓一篇文章的內文」。

為什麼只有三立跟 NOWnews（2026-11-04 查過各家 robots.txt）：
- 聯合新聞網：robots.txt 明寫內容不得用於 LLM／AI，也不得商業使用 → 不收
- 自由時報、中時新聞網：robots.txt 封鎖 ClaudeBot / anthropic-ai → 不收
- ETtoday：用 RSL 授權，AI 使用要付費 → 先不收
- 三立新聞網：robots.txt 明確允許 ClaudeBot → 收
- NOWnews：沒有限制 AI，只擋了幾個不相干的路徑 → 收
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
    need_store_word = True   # prefilter 要不要求標題有店家／吃的字眼（見 prefilter.looks_like_deal）
    body_selector = ""

    def list_articles(self, f: Fetcher) -> list[Article]:
        raise NotImplementedError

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


SOURCES: dict[str, Source] = {s.name: s for s in (NowNews(), Setn())}


def parse_iso(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
