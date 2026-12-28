"""用 Claude 把一篇新聞整理成結構化的優惠清單。

一篇優惠新聞常常列好幾家（「超商本週咖啡優惠：全家拿鐵 25 元、7-11 美式買 2 送 2」），
所以回傳的是一個陣列，一家一個檔期一筆。不是優惠的文章回空陣列。

用 structured outputs（output_config.format）保證回來的是合法 JSON；欄位內容另外在
validate() 再檢查一次（日期格式、分類、起訖順序），不合格的那一筆直接丟掉、記在報告裡，
不會讓一筆壞資料拖垮整篇。

模型預設 claude-opus-5-5，可以用環境變數 TW_DEALS_MODEL 換。這是固定格式的抽取工作，
換 claude-haiku-5-5 的話費用大約是 1/40；要不要換、品質夠不夠，先拿幾天的結果比一比再決定。
"""

from __future__ import annotations

import json
import os
import re
from datetime import date

from .kinds import KINDS as CATEGORIES, guess_kind  # noqa: E402
DEAL_TYPES = ("discount", "spend_gift", "bogo", "gift", "card_cashback", "points", "other")
COUNTIES = ("台北市", "新北市", "基隆市", "桃園市", "新竹市", "新竹縣", "苗栗縣", "台中市", "彰化縣", "南投縣",
            "雲林縣", "嘉義市", "嘉義縣", "台南市", "高雄市", "屏東縣", "宜蘭縣", "花蓮縣", "台東縣", "澎湖縣",
            "金門縣", "連江縣")
DEFAULT_MODEL = "claude-opus-5-5"

# 用餐時段，跟 schema_v3_meal_slots.sql、template.html 的 SLOTS 同一份切法（分鐘，宵夜跨過午夜）
MEAL_SLOTS = {
    "breakfast": (5 * 60, 10 * 60 + 30),
    "lunch": (10 * 60 + 30, 14 * 60),
    "afternoon": (14 * 60, 17 * 60),
    "dinner": (17 * 60, 21 * 60),
    "late": (21 * 60, 29 * 60),       # 21:00 到隔天 05:00
}

SCHEMA = {
    "type": "object",
    "properties": {
        "offers": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "brand": {"type": "string"},
                    "category": {"type": "string", "enum": list(CATEGORIES)},
                    "title": {"type": "string"},
                    "detail": {"type": "string"},
                    "deal_type": {"type": "string", "enum": list(DEAL_TYPES)},
                    "payment_req": {"type": "string"},
                    "membership": {"type": "string"},
                    # 沒有就空字串：用最單純的 string 型別，不賭 structured outputs 對 null 聯集型別的支援
                    "starts_at": {"type": "string"},
                    "ends_at": {"type": "string"},
                    "regions": {"type": "array", "items": {"type": "string"}},
                    "venue": {"type": "string"},
                    "time_from": {"type": "string"},
                    "time_to": {"type": "string"},
                    "meal_slots": {"type": "array", "items": {"type": "string", "enum": list(MEAL_SLOTS)}},
                },
                "required": ["brand", "category", "title", "detail", "deal_type", "payment_req",
                             "membership", "starts_at", "ends_at", "regions", "venue", "time_from", "time_to", "meal_slots"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["offers"],
    "additionalProperties": False,
}

SYSTEM = f"""你在幫一個整理台灣優惠的網站，把新聞文章整理成結構化的優惠資料。網站收餐飲、超商、量販超市（全聯、家樂福、好市多這類）的優惠；另外也收：特賣會、免費贈品／小樣、百貨專櫃（週年慶、專櫃滿額禮）、美妝藥妝店（屈臣氏、康是美、寶雅這類買多少打折）、親子（嬰幼兒用品、樂園門票、給小孩的活動）。

規則：
- 一個品牌的一個優惠檔期一筆。文章列了五家店，就回五筆。
- 優惠懶人包常按品牌分段，每段再按管道（門市、APP、LINE 禮物）跟日期分小段。每一小段都要逐一看過、各自成一筆，不要跳過文末的店家。
- 同一檔活動在文章裡出現兩次（開頭摘要一次、後面細項又一次），只算一筆。
- 只收文章裡寫明的優惠，不要推測或補充。抽獎、集點換贈品這種不確定拿得到的不收。
- 百貨週年慶、專櫃滿額禮要收，category 填「百貨專櫃」：brand 寫百貨或專櫃品牌（「SOGO」「新光三越」「蘭蔻」），title 寫最划算的那一句（「滿 3000 送 300」「滿額禮送 7 件組」「全館 8 折」），detail 寫日期、哪幾館、門檻、限量。
- 美妝藥妝店（屈臣氏、康是美、寶雅、Tomod's、日藥本舖、松本清）的「買多少打折」「第二件 N 折」「滿額折」「滿額送」要收，category 填「美妝藥妝」，title 寫「指定商品 2 件 75 折」這種。
- 親子優惠要收，category 填「親子」：尿布、奶粉、嬰幼兒用品、童裝、玩具的折扣或滿額送，樂園、親子館的門票優惠，免費或有贈品的兒童活動（deal_type 填 gift）。只給大人的活動不要放這裡；餐廳的兒童餐優惠照餐飲分類。
- 來源寫「官方活動頁」的：照括號裡的說明填 brand、venue、regions、category。內容沒有寫明折扣、贈品或免費的，回空陣列；要抽獎才有的不收；只有綁某張信用卡分期的不收。
- 服飾、3C、銀行本身的一般促銷不收（特賣會、童裝、百貨公司裡的活動例外）；但「刷某銀行信用卡在某餐廳／超商有回饋」要收，category 照店家分類。
- 外送平台（foodpanda、Uber Eats）的優惠、優惠碼要收，category 填「外送」，優惠碼寫進 detail。
- 交通、旅遊的優惠要收，category 填「交通旅遊」：TPASS 常客回饋、Taiwan PASS 周遊券、高鐵台鐵早鳥／折扣、航空公司機票促銷、叫車（Uber、計程車）優惠碼、飯店住宿促銷、旅展。title 寫最划算的那一句（「Taiwan PASS 台鐵版五折 1250 元」），detail 寫要怎麼買／登錄、期限、限量。只有新航線開航、沒有折扣的不收。
- 特賣會要收，不限商品（美妝、服飾、家電、零食、家具都算）：品牌特賣會、倉庫拍賣、清倉、開倉、員購、暢貨中心的限期活動。category 填「特賣會」，deal_type 填 discount。brand 寫主辦品牌（好幾個品牌一起的寫特賣會名稱），title 寫「XX 特賣會 全面 3 折起」這種，detail 寫有哪些品牌／品項、折扣、要不要預約或邀請函、付款方式。一定要有地點跟日期，沒寫地點的不收。
- 免費贈品／小樣要收，不限商品：門市免費領試用品、App 或官網登記索取小樣、到店就送的贈品、完成簡單任務（加 LINE、打卡）就送的。category 填「贈品小樣」，deal_type 填 gift。title 寫拿得到什麼（「免費領保養品小樣 3 件組」），detail 寫怎麼拿、限量多少、到哪裡領。要消費滿額才送的、抽獎的不算贈品小樣：滿額送照店家分類（餐飲照餐飲、百貨專櫃、美妝藥妝），抽獎不收。
- 標明「消費展」的展覽館展覽（家具展、家電展、旅展、婦幼展、美容展、寵物展、食品展…）：收成一筆，category 填「特賣會」，deal_type 填 discount，brand 寫展覽館（「台北世貿」或「南港展覽館」，不要寫主辦公司全名），title 寫展名（「2026 電器空調影音大展」），detail 寫展出時間、入場方式或票價（有寫才寫），最後加一句「現場展售，優惠以主辦單位公告為準」。文章有寫具體的折扣、贈品就寫進 detail。
- Accupass 活動頁的特賣會：照上面特賣會的規則；說明文字用自己的話整理重點（品項、折扣、時間），不要整段照抄。
- venue：活動地點有寫就填「場地名稱＋地址」（例如「台北世貿一館（台北市信義路五段 5 號）」）；連鎖店全門市都有、或線上領取的填空字串。特賣會一定要填。
- category 照店家選一個：超商（7-11、全家、萊爾富、OK）、量販超市（全聯、家樂福、好市多、美廉社、大潤發）、手搖飲、咖啡（星巴克、路易莎、超商以外的咖啡店）、速食（麥當勞、肯德基、摩斯、披薩）、早餐早午餐、火鍋燒肉、日式（拉麵、壽司、丼飯）、吃到飽、甜點麵包、其他餐廳、特賣會、贈品小樣、百貨專櫃（百貨公司、週年慶、專櫃品牌）、美妝藥妝（屈臣氏、康是美、寶雅這類）、親子（嬰幼兒用品、樂園、兒童活動）、外送（foodpanda、Uber Eats）、交通旅遊（大眾運輸、機票、叫車、住宿）。超商賣的咖啡算「超商」；特賣會、贈品小樣照上面的規則，優先於店家分類。
- 文章根本不是在講優惠（新品開賣沒有折扣、店家展店、食安新聞），回空陣列。
- brand：店家品牌，用一般人習慣的寫法（7-ELEVEN 寫「7-11」）。
- title：一句話講清楚優惠，例如「大杯拿鐵第二杯半價」，20 字以內，不要加驚嘆號。
- detail：條件、限制、適用品項、時段，沒有就空字串。這段直接給客人看：只寫優惠本身，不要寫「文章未指明」「文內另有」這種對來源的說明，不要夾英文或拉丁文的贅字。
- deal_type：discount 折扣／特價、spend_gift 滿額送、bogo 買一送一或買 N 送 N、gift 免費贈送、card_cashback 刷卡或支付回饋、points 點數加倍；上面都不是才填 other。
- category 上面都不合、但符合收錄規則的（例如寵物用品店的買多打折），填「其他」。
- payment_req：限定付款方式才寫，寫細節（「限 LINE Pay」「限玉山銀行信用卡」），不限就空字串。
- membership：要加會員、下載 APP、加 LINE 好友才能用就寫，不用就空字串。
- starts_at / ends_at：YYYY-MM-DD。文章沒寫年份就用發布日期推算（11 月發的文章寫 1/5，是隔年）。只寫「即日起」的開始日用發布日期；沒寫結束日填空字串。
- time_from / time_to：優惠限定一天中的某段時間才寫，HH:MM 24 小時制（「晚上 5 點到 8 點 59 分」寫 17:00、20:59）；全天都能用就都填空字串。
- meal_slots：這筆優惠適合哪些用餐時段，可複選：breakfast 早餐 05:00–10:30、lunch 午餐 10:30–14:00、afternoon 下午茶 14:00–17:00、dinner 晚餐 17:00–21:00、late 宵夜 21:00–05:00。照店家類型跟品項判斷：早餐店只有 breakfast；咖啡、手搖飲是 breakfast、lunch、afternoon；火鍋燒肉是 lunch、dinner、late；超商 24 小時的商品四個時段都選。有寫 time_from／time_to 的不用管這欄，程式會照時間算。
- regions：全台都有就寫 ["全台"]；限定縣市就列縣市，名稱只能用：{"、".join(COUNTIES)}。
"""


def build_prompt(title: str, published: str | None, body: str) -> str:
    return f"發布日期：{published or '不明'}\n標題：{title}\n\n內文：\n{body}"


def extract(client, title: str, published: str | None, body: str, model: str | None = None) -> tuple[list[dict], dict]:
    """回傳（優惠清單, 用量資訊）。client 是 anthropic.Anthropic()，測試時換成假的。"""
    model = model or os.environ.get("TW_DEALS_MODEL") or DEFAULT_MODEL
    kwargs = dict(
        model=model,
        max_tokens=16000,
        system=SYSTEM,
        messages=[{"role": "user", "content": build_prompt(title, published, body)}],
        # effort 越高讀得越仔細、也越貴。TW_DEALS_EFFORT 可以調：low / medium / high
        output_config={"effort": os.environ.get("TW_DEALS_EFFORT") or "low",
                       "format": {"type": "json_schema", "schema": SCHEMA}},
    )
    if model in ("claude-opus-5-5", "claude-opus-5", "claude-fable-5-1"):
        # 被安全分類器誤擋時，由 API 自動換模型重試（Haiku 沒有這個功能）
        kwargs.update(betas=["server-side-fallback-2026-07-01"], fallbacks="default")
        resp = client.beta.messages.create(**kwargs)
    else:
        resp = client.messages.create(**kwargs)

    usage = {"model": model, "effort": kwargs["output_config"]["effort"], "input_tokens": resp.usage.input_tokens, "output_tokens": resp.usage.output_tokens,
             "stop_reason": resp.stop_reason}
    if resp.stop_reason in ("refusal", "max_tokens"):
        return [], usage
    text = next((b.text for b in resp.content if b.type == "text"), "")
    return json.loads(text).get("offers", []), usage


DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def _time(v):
    """「17:00」→ 1020（分鐘）；空的回 None；格式不對丟 ValueError。24:00 當成 23:59。"""
    if v in (None, ""):
        return None
    v = str(v).strip().replace("：", ":")
    if v == "24:00":
        v = "23:59"
    m = TIME_RE.match(v)
    if not m:
        raise ValueError(f"時間格式不對：{v!r}")
    return int(m.group(1)) * 60 + int(m.group(2))


def slots_for_window(start: int, end: int) -> list[str]:
    """優惠時間跟哪些時段重疊。跨午夜（22:00–02:00）也算得對：凌晨那段加 24 小時再比一次。"""
    if end <= start:
        end += 24 * 60
    out = []
    for name, (a, b) in MEAL_SLOTS.items():
        for shift in (0, 24 * 60, -24 * 60):
            if start < b + shift and a + shift < end:
                out.append(name)
                break
    return out


def _date(v):
    if v in (None, ""):
        return None
    if not isinstance(v, str) or not DATE_RE.match(v):
        raise ValueError(f"日期格式不對：{v!r}")
    date.fromisoformat(v)   # 2026-02-30 這種會在這裡丟錯
    return v


def validate(o: dict) -> dict:
    """檢查一筆 AI 回來的優惠，合格就回傳整理過的版本，不合格丟 ValueError（訊息寫中文，進報告）。"""
    brand, title = str(o.get("brand", "")).strip(), str(o.get("title", "")).strip()
    if not brand or not title:
        raise ValueError("缺品牌或標題")
    category = o.get("category")
    if category not in CATEGORIES:
        if category in ("餐飲", "超商", "", None):   # 舊格式或沒給：用關鍵字猜，不要整筆丟掉
            category = guess_kind(brand, title, str(o.get("detail", "")), old=category or "")
        else:
            raise ValueError(f"分類不在範圍內：{category!r}")
    if o.get("deal_type") not in DEAL_TYPES:
        raise ValueError(f"優惠類型不對：{o.get('deal_type')!r}")
    starts, ends = _date(o.get("starts_at")), _date(o.get("ends_at"))
    if starts and ends and starts > ends:
        raise ValueError(f"開始日 {starts} 在結束日 {ends} 之後")
    t_from, t_to = _time(o.get("time_from")), _time(o.get("time_to"))
    if (t_from is None) != (t_to is None):
        t_from = t_to = None            # 只寫了一半（「晚上 5 點起」），當成沒有限定時間
    if t_from is not None:
        slots = slots_for_window(t_from, t_to)   # 有寫時間就照時間算，不信 AI 猜的
    else:
        slots = [x for x in MEAL_SLOTS if x in (o.get("meal_slots") or [])]
    if len(slots) == len(MEAL_SLOTS):
        slots = []                       # 五個都選＝不限時段，存空陣列
    regions = [r.replace("臺", "台") for r in (o.get("regions") or [])]
    regions = ["全台"] if (not regions or "全台" in regions) else [r for r in regions if r in COUNTIES]
    if not regions:
        raise ValueError(f"縣市名稱都對不上：{o.get('regions')!r}")
    if category == "特賣會" and not str(o.get("venue") or "").strip():
        raise ValueError("特賣會沒寫地點")
    if category in ("特賣會", "贈品小樣", "親子"):
        slots = []                       # 不是吃的，不分用餐時段
    return {
        "brand_name": brand, "category": category, "title": title,
        "detail": str(o.get("detail", "")).strip(), "deal_type": o["deal_type"],
        "payment_req": str(o.get("payment_req", "")).strip(), "membership": str(o.get("membership", "")).strip(),
        "starts_at": starts, "ends_at": ends, "regions": regions,
        "venue_name": (str(o.get("venue") or "").strip() or None),
        "meal_slots": slots,
        "time_from": None if t_from is None else f"{t_from // 60:02d}:{t_from % 60:02d}",
        "time_to": None if t_to is None else f"{t_to // 60:02d}:{t_to % 60:02d}",
    }
