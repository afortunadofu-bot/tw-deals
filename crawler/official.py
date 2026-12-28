"""官方通路的活動頁（2026-12-28）：百貨、美妝、親子。新聞幾乎不報這幾類（當天 549 篇標題只有 1 篇能收），所以直接看店家自己公布的活動。

收（robots.txt 沒擋我們、也沒擋 AI 爬蟲，條款沒禁止程式讀取，活動有寫成文字）：
  遠東百貨、漢神、京站、寶雅、啄木鳥藥局（尿布奶粉）、遠雄海洋公園、義大遊樂世界
不收：丁丁藥局、BabyHome（擋 AI）、屈臣氏（擋程式）、LaLaport、玩具反斗城、Tomod's、六福村（條款限制轉用或複製）、
  劍湖山、野柳海洋世界、麗寶（robots.txt 有針對 AI 爬蟲的規則）、康是美、大樹（活動都是圖片，讀不到字）、SOGO（主要是購物網站的商品折扣）
只取優惠內容、日期、地點這些事實，自己寫一句話，每筆連回原頁。

跟新聞不一樣的地方：
  - model：一頁通常只有一個活動，用便宜的 Haiku 就夠（新聞一篇列好幾家，還是用原本的模型）
  - max_per_run：每家每天最多看幾頁，不佔新聞的額度
  - official = True：官網上已經不見、又沒寫截止日的優惠會自動下架（crawl.py 的 expire_missing）
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote, urljoin

from bs4 import BeautifulSoup

from .sources import Article, Fetcher, Source, _clean

TW = timezone(timedelta(hours=8))
DEAL = re.compile(r"折|優惠|滿\s*[\d$＄,]+|滿額|滿千|買.{0,4}送|贈|免費|特價|特賣|回饋|抵用|早鳥|半價|加碼|加價購|\d+\s*元|\$\s*\d+")
SKIP = re.compile(r"得獎|中獎|名單|兌畢|公告|防詐|詐騙|招募|招標|徵求|拾獲|抽獎|月月抽|改裝|停演|保養維修|預約方式|會員權益")
KIDS = re.compile(r"親子|兒童|小小|童裝|寶寶|寶貝|嬰|手作|體驗營|DIY", re.I)


def today_tw():
    return datetime.now(TW).date()


class Official(Source):
    tier = 1
    official = True
    model = "claude-haiku-5-5"
    max_per_run = 6
    note = ""               # 給 AI 的說明：品牌怎麼寫、在哪個縣市
    link = ""               # 活動內頁網址的樣子
    host = ""               # 這個來源的網址開頭（expire_missing 用）

    def wants(self, title: str) -> bool:
        return not SKIP.search(title)

    def list_articles(self, f: Fetcher) -> list[Article]:
        soup = BeautifulSoup(f.get(self.list_url), "lxml")
        found: dict[str, str] = {}
        for a in soup.find_all("a", href=re.compile(self.link)):
            url = urljoin(self.list_url, a["href"]).split("?EntryPoint")[0]
            title = _clean(a.get_text(" ")) or a.get("aria-label") or " ".join(i.get("alt", "") for i in a.find_all("img"))
            if len(title) > len(found.get(url, "")):
                found[url] = title
        arts = [Article(self.name, u, t) for u, t in found.items() if t]
        return sorted(arts, key=lambda a: not DEAL.search(a.title))      # 標題就寫了優惠的先看（每天有上限）

    def text(self, soup: BeautifulSoup) -> str:
        return " ".join(_clean(e.get_text(" ")) for e in soup.select(self.body_selector))

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        soup = BeautifulSoup(f.get(art.url), "lxml")
        if not art.title:
            art.title = _clean(soup.title.get_text()) if soup.title else ""
        for junk in soup.select("script, style, nav, header, footer"):
            junk.decompose()
        body = self.text(soup)[:3000]
        # 內頁只有圖片、也沒寫到任何優惠：不送 AI
        art.body = f"（來源：官方活動頁。今天是 {today_tw()}。{self.note}）\n活動：{art.title}\n內容：{body}" if DEAL.search(f"{art.title} {body}") else ""
        return art


class Feds(Official):
    """遠東百貨：全台各店的活動都在一張清單，卡片上就有店別、日期。"""
    name = "feds"
    list_url = "https://www.feds.com.tw/tw/Event/List"
    host = "https://www.feds.com.tw/"
    max_per_run = 14
    body_selector = "div.editor-area"
    note = ("brand 寫「遠東百貨」，活動名稱前面【】是哪一家店，venue 寫「遠東百貨○○店」，regions 填那家店所在的縣市，【全台】才寫全台。"
            "一般專櫃折扣、滿額禮 category 填「百貨專櫃」；給小孩的活動、童裝玩具填「親子」；餐廳照餐飲分類")

    def list_articles(self, f: Fetcher) -> list[Article]:
        soup = BeautifulSoup(f.get(self.list_url), "lxml")
        today, seen, out = today_tw(), set(), []
        for a in soup.select('a[href*="/Event/Detail/"]'):
            h, days = a.select_one(".act-title"), [t.get("datetime", "") for t in a.select("time")]
            if not h or len(days) < 2:
                continue
            title = _clean(h.get_text(" "))
            # 已經結束、還要一週以上才開始的先不看；同一個標題常常一館貼好幾則，看一則就好
            if title in seen or days[1] < today.isoformat() or days[0] > (today + timedelta(days=7)).isoformat():
                continue
            seen.add(title)
            desc = a.select_one("p.desc")
            out.append(Article(self.name, urljoin(self.list_url, a["href"]).split("?")[0],
                               f"{title}（{days[0]}～{days[1]}）{_clean(desc.get_text(' ')) if desc else ''}"))
        return out

    def wants(self, title: str) -> bool:
        return super().wants(title) and bool(DEAL.search(title) or KIDS.search(title))


class Hanshin(Official):
    """漢神百貨、漢神巨蛋（高雄）、漢神洲際（台中）：首頁列出最新消息。"""
    name = "hanshin"
    list_url = "https://www.hanshin.com.tw/"
    host = "https://www.hanshin.com.tw/"
    link = r"/News/.+/.+"
    body_selector = "section._text, div._articlecontent"
    note = ("brand 寫「漢神百貨」「漢神巨蛋」或「漢神洲際」，漢神百貨跟漢神巨蛋在高雄市、漢神洲際在台中市。category 填「百貨專櫃」，"
            "特賣會填「特賣會」，給小孩的活動填「親子」；只是快閃店、展覽、介紹商品，沒有寫折扣或贈品的不收")

    def wants(self, title: str) -> bool:
        return super().wants(title) and "Pop-up" not in title and "銀行活動" not in title


class Qsquare(Official):
    """京站時尚廣場（台北、小碧潭）。內頁前後都是選單，只取活動標題到「更多活動情報推薦」中間那段。"""
    name = "qsquare"
    list_url = "https://www.qsquare.com.tw/event-list.php?lv01_type=ALL"
    host = "https://www.qsquare.com.tw/"
    link = r"event-detail\.php"
    note = "brand 寫「京站」，台北店在台北市、小碧潭店在新北市，沒寫哪一店就是台北店。category 填「百貨專櫃」，只是快閃店、打卡活動沒有優惠的不收"

    def list_articles(self, f: Fetcher) -> list[Article]:
        out = []
        for a in super().list_articles(f):
            d = re.findall(r"(\d{4})\.(\d{2})\.(\d{2})", a.title)
            if d and "-".join(d[-1]) >= today_tw().isoformat():
                out.append(a)
        return out

    def text(self, soup: BeautifulSoup) -> str:
        t = _clean(soup.get_text(" ")).split("更多活動情報推薦")[0]
        return t.rsplit("分享活動", 1)[1] if "分享活動" in t else ""

    def wants(self, title: str) -> bool:
        return super().wants(title) and "快閃" not in title


class Poya(Official):
    """寶雅：當期活動。常常沒寫截止日（送完為止），所以靠「官網不見了就下架」。"""
    name = "poya"
    list_url = "https://www.poya.com.tw/events/"
    host = "https://www.poya.com.tw/"
    link = r"events-detail/\d+"
    body_selector = "div.textEditor"
    note = "brand 寫「寶雅」，全台門市。category 填「美妝藥妝」；主要是尿布、奶粉這些嬰兒用品才填「親子」。沒寫結束日就空字串，寫「送完為止」的放進 detail"


class PoyaNews(Poya):
    """寶雅主題活動：每月會員禮、支付回饋，內文有寫日期。"""
    name = "poya_news"
    list_url = "https://www.poya.com.tw/news/24/"
    link = r"news-detail/\d+"


class Woodpecker(Official):
    """啄木鳥藥局：尿布、嬰兒用品的檔期活動全寫在首頁選單。一次送整張清單（一次 AI 呼叫），每半個月看一次。"""
    name = "woodpecker"
    list_url = "https://www.woodpecker.com.tw/"
    host = "https://www.woodpecker.com.tw/"
    note = ("brand 寫「啄木鳥藥局」，全台門市。這是一張活動清單，一行一個。只收嬰幼兒的（尿布、奶粉、濕巾、嬰兒用品），category 填「親子」；"
            "成人尿褲、漏尿墊、來復易不收。同一個品牌折扣一樣的合併成一筆，把系列寫進 detail，最多 8 筆。"
            "「12 月」是整個月，「12/1~12/3 ~ 12/14~12/31」是兩段，starts_at、ends_at 用現在這一段")

    def list_articles(self, f: Fetcher) -> list[Article]:
        d = today_tw()
        soup = BeautifulSoup(f.get(self.list_url), "lxml")
        self._lines = list(dict.fromkeys(_clean(a.get_text(" ")) for a in soup.select('a[href*="activity_specify/"]')))
        if not self._lines:
            raise ValueError("啄木鳥藥局找不到活動清單，網頁版型可能改了")
        return [Article(self.name, f"{self.list_url}#{d:%Y%m}{'a' if d.day < 16 else 'b'}", f"啄木鳥藥局 {d.month} 月檔期活動", f"{d}T00:00:00+08:00")]

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        if not getattr(self, "_lines", None):
            self.list_articles(f)
        lines = [x for x in self._lines if not re.search(r"成人|來復易|漏尿|安親|包大人", x)]
        art.body = f"（來源：官方活動頁。今天是 {today_tw()}。{self.note}）\n" + "\n".join(lines) if lines else ""
        return art


class OceanPark(Official):
    name = "oceanpark"
    list_url = "https://www.farglory-oceanpark.com.tw/info/857yn93NX3Ms2pId"
    host = "https://www.farglory-oceanpark.com.tw/"
    link = r"/info-in/"
    body_selector = "div.article-body"
    note = "brand 寫「遠雄海洋公園」，在花蓮縣。門票優惠、免費入園、贈品 category 填「親子」；只是介紹表演或設施的不收"


class EdaPark(Official):
    name = "edapark"
    list_url = "https://www.edathemepark.com.tw/News"
    host = "https://www.edathemepark.com.tw/"
    link = r"/News/\d+"
    body_selector = "div.news-content"
    note = "brand 寫「義大遊樂世界」，在高雄市。日期是民國年（115 年＝2026 年、116 年＝2027 年）。門票優惠、贈品 category 填「親子」"

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        if re.fullmatch(r"more\s*>?", art.title.strip(), re.I):
            art.title = ""           # 清單上只寫「more >」：用內頁的標題
        art = super().fetch_body(f, art)
        if SKIP.search(art.title):
            art.body = ""
        return art


OFFICIAL = (Feds(), Hanshin(), Qsquare(), Poya(), PoyaNews(), Woodpecker(), OceanPark(), EdaPark())


def same_page(url: str) -> str:
    """比網址用：中文網址有沒有編碼都算同一頁。"""
    return unquote(url or "").rstrip("/")
