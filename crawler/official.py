"""官方通路的活動頁（2026-12-28）：百貨、美妝、親子。新聞幾乎不報這幾類（當天 549 篇標題只有 1 篇能收），所以直接看店家自己公布的活動。

收（robots.txt 沒擋我們、也沒擋 AI 爬蟲，條款沒禁止程式讀取，活動有寫成文字）：
  漢神、京站、啄木鳥藥局（尿布奶粉）、ORBIS、THE BODY SHOP、遠雄海洋公園、義大遊樂世界
不收：遠東百貨、寶雅（robots 允許、在台灣的電腦讀得到，但 2026-12-28 GitHub 主機連過去回 403，拒絕就不繞）、歐舒丹（條款：引用要書面同意）、
  丁丁藥局、BabyHome（擋 AI）、屈臣氏（擋程式）、LaLaport、玩具反斗城、Tomod's、六福村（條款限制轉用或複製）、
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
SKIP = re.compile(r"得獎|中獎|名單|兌畢|公告|防詐|詐騙|招募|招標|徵求|拾獲|抽獎|月月抽|改裝|停演|保養維修|預約方式|會員權益|票根|里程回饋|演唱會")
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

    def tidy(self, o: dict, title: str) -> dict:
        """AI 整理完再用程式修一次。百貨裡的品牌折扣不是特賣會：標題真的寫「特賣會」才算，不然首頁那一列會被洗版。"""
        if o["category"] == "特賣會" and "特賣會" not in f"{title}{o['title']}":
            o["category"] = "百貨專櫃"
        return o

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


COUNTER = ("一頁列了好幾個專櫃品牌時，title 一定要用專櫃品牌名開頭（例如「VACANZA 滿 3000 折 300」），不然看不出要去哪一櫃；"
           "「滿額送」要寫出滿多少，沒寫金額的不收。要先有演唱會票根、一整年累積消費達標、特定會員等級才有的不收；"
           "其他要符合條件才有的（點數兌換、限某種身分），條件要寫進 title")


class Hanshin(Official):
    """漢神百貨、漢神巨蛋（高雄）、漢神洲際（台中）：首頁列出最新消息。"""
    name = "hanshin"
    list_url = "https://www.hanshin.com.tw/"
    host = "https://www.hanshin.com.tw/"
    link = r"/News/.+/.+"
    body_selector = "section._text, div._articlecontent"
    note = ("brand 寫「漢神百貨」「漢神巨蛋」或「漢神洲際」，漢神百貨跟漢神巨蛋在高雄市、漢神洲際在台中市。category 填「百貨專櫃」，"
            "特賣會填「特賣會」，給小孩的活動填「親子」；只是快閃店、展覽、介紹商品，沒有寫折扣或贈品的不收。"
            + COUNTER)

    def wants(self, title: str) -> bool:
        return super().wants(title) and "Pop-up" not in title and "銀行活動" not in title


class Qsquare(Official):
    """京站時尚廣場（台北、小碧潭）。內頁前後都是選單，只取活動標題到「更多活動情報推薦」中間那段。"""
    name = "qsquare"
    list_url = "https://www.qsquare.com.tw/event-list.php?lv01_type=ALL"
    host = "https://www.qsquare.com.tw/"
    link = r"event-detail\.php"
    note = "brand 寫「京站」，台北店在台北市、小碧潭店在新北市，沒寫哪一店就是台北店。category 填「百貨專櫃」，只是快閃店、打卡活動沒有優惠的不收。" + COUNTER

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


class OnePage(Official):
    """活動全寫在首頁的店：一次送整張清單（一次 AI 呼叫），每半個月看一次。
    半個月後網址的 # 後面換了，上一批沒寫截止日的就會下架，由新的一批接上。"""
    lines_from = "a[href]"            # 哪些連結是活動
    keep = DEAL                       # 哪幾行要
    drop = re.compile(r"公告|新會員|期限品|NT\$")

    def list_articles(self, f: Fetcher) -> list[Article]:
        d = today_tw()
        soup = BeautifulSoup(f.get(self.list_url), "lxml")
        texts = (_clean(a.get_text(" ")) or " ".join(i.get("alt", "") for i in a.find_all("img")) for a in soup.select(self.lines_from))
        self._lines = [x for x in dict.fromkeys(texts) if len(x) > 6 and self.keep.search(x) and not self.drop.search(x)]
        if not self._lines:
            raise ValueError("找不到活動清單，網頁版型可能改了")
        return [Article(self.name, f"{self.list_url}#{d:%Y%m}{'a' if d.day < 16 else 'b'}", f"{self.brand} {d.month} 月檔期活動", f"{d}T00:00:00+08:00")]

    def fetch_body(self, f: Fetcher, art: Article) -> Article:
        if not getattr(self, "_lines", None):
            self.list_articles(f)
        art.body = f"（來源：官方活動頁。今天是 {today_tw()}。{self.note}）\n" + "\n".join(self._lines[:60])
        return art


class Woodpecker(OnePage):
    """啄木鳥藥局：尿布、嬰兒用品。"""
    name, brand = "woodpecker", "啄木鳥藥局"
    list_url = host = "https://www.woodpecker.com.tw/"
    lines_from = 'a[href*="activity_specify/"]'
    drop = re.compile(r"成人|來復易|漏尿|安親|包大人")
    note = ("brand 寫「啄木鳥藥局」，全台門市。這是一張活動清單，一行一個。只收嬰幼兒的（尿布、奶粉、濕巾、嬰兒用品），category 填「親子」。"
            "同一個品牌折扣一樣的合併成一筆，把系列寫進 detail，最多 8 筆。"
            "「12 月」是整個月，「12/1~12/3 ~ 12/14~12/31」是兩段，starts_at、ends_at 用現在這一段")


ONLINE = ("category 填「美妝藥妝」，全台，detail 開頭寫「官網活動」。這是官網首頁的活動標題，一行一個。只收整個系列或任選幾件的折扣、買送、滿額贈，"
          "標題寫清楚是什麼商品、折多少；單一商品的特價、會員專屬不收；沒寫日期就空字串，不要自己猜")


class Orbis(OnePage):
    name, brand = "orbis", "ORBIS"
    list_url = host = "https://www.orbis.com.tw/"
    note = "brand 寫「ORBIS」。" + ONLINE


class BodyShop(OnePage):
    name, brand = "bodyshop", "THE BODY SHOP"
    list_url = host = "https://shop.thebodyshop.com.tw/"
    note = "brand 寫「THE BODY SHOP」。" + ONLINE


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


OFFICIAL = (Hanshin(), Qsquare(), Woodpecker(), Orbis(), BodyShop(), OceanPark(), EdaPark())


def same_page(url: str) -> str:
    """比網址用：中文網址有沒有編碼都算同一頁。"""
    return unquote(url or "").rstrip("/")
