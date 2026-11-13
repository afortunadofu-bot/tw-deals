"""從 Python（爬蟲、匯出、匯入舊資料）連 Cloudflare D1：用 Cloudflare 的 REST API，不用裝 wrangler。

要兩個環境變數（GitHub Actions 裡是 Secret／Variable，見 SETUP.md）：
  CLOUDFLARE_API_TOKEN   權限要有 D1 Edit。只放 GitHub Secrets，不要寫進任何檔案
  CLOUDFLARE_ACCOUNT_ID  帳號編號，不是祕密
資料庫編號讀 wrangler.toml（網站後端跟這裡用同一個）；要換可以設 D1_DATABASE_ID。
"""

from __future__ import annotations

import os
import tomllib
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
PLACEHOLDER = "00000000-0000-0000-0000-000000000000"


def database_id(root: Path = ROOT) -> str:
    env = os.environ.get("D1_DATABASE_ID")
    if env:
        return env
    conf = tomllib.loads((root / "wrangler.toml").read_text("utf-8"))
    return next((d["database_id"] for d in conf.get("d1_databases", []) if d.get("binding") == "DB"), "")


def configured(root: Path = ROOT) -> bool:
    """有 API Token、帳號編號，wrangler.toml 也填了真的資料庫編號，才算接上 D1。"""
    db = database_id(root)
    return bool(os.environ.get("CLOUDFLARE_API_TOKEN") and os.environ.get("CLOUDFLARE_ACCOUNT_ID") and db and db != PLACEHOLDER)


class D1Error(RuntimeError):
    pass


class D1:
    def __init__(self, account_id: str, database_id: str, token: str, session: requests.Session | None = None):
        self.url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/d1/database/{database_id}/query"
        self.s = session or requests.Session()
        self.s.headers.update({"Authorization": f"Bearer {token}", "Content-Type": "application/json"})

    @classmethod
    def from_env(cls, root: Path = ROOT) -> "D1":
        if not configured(root):
            raise D1Error("還沒接上 Cloudflare D1：要設定 CLOUDFLARE_API_TOKEN、CLOUDFLARE_ACCOUNT_ID，wrangler.toml 要填 database_id")
        return cls(os.environ["CLOUDFLARE_ACCOUNT_ID"], database_id(root), os.environ["CLOUDFLARE_API_TOKEN"])

    def query(self, sql: str, params: list | tuple = ()) -> dict:
        """執行一句 SQL，回傳 {results: [...], meta: {...}}。D1 一句最多綁 100 個參數。"""
        r = self.s.post(self.url, json={"sql": sql, "params": list(params)}, timeout=60)
        try:
            data = r.json()
        except ValueError:
            data = {}
        if r.status_code >= 400 or not data.get("success", False):
            msg = "; ".join(e.get("message", "") for e in data.get("errors", [])) or f"HTTP {r.status_code}"
            raise D1Error(f"D1 查詢失敗：{msg}")
        return data["result"][0]

    def rows(self, sql: str, params: list | tuple = ()) -> list[dict]:
        return self.query(sql, params).get("results", [])

    def changes(self, sql: str, params: list | tuple = ()) -> int:
        return int(self.query(sql, params).get("meta", {}).get("changes", 0))


def schema_statements(root: Path = ROOT) -> list[str]:
    """schema.sql 拆成一句一句（D1 的 REST API 一次送一句）。檔案裡的註解跟字串都沒有半形分號。"""
    lines = [ln.split("--", 1)[0] for ln in (root / "schema.sql").read_text("utf-8").splitlines()]
    return [s.strip() for s in "\n".join(lines).split(";") if s.strip()]


# 後來才加的欄位：舊的表沒有就補上（SQLite 的 add column 不能寫 if not exists，所以先查）
ADDED_COLUMNS = {
    "codes": [("kind", "text not null default 'public'"), ("last_up", "text"), ("last_down", "text"), ("owner", "text not null default ''")],
}


def ensure_schema(db, root: Path = ROOT) -> None:
    """建資料表（全部 if not exists，重複跑不會清資料）。爬蟲、匯入、匯出開始前都先跑，誰先跑都不會撞到「沒有這張表」。"""
    migrate_offers_categories(db, root)
    for stmt in schema_statements(root):
        db.query(stmt)
    ensure_columns(db)


def ensure_columns(db) -> list[str]:
    """回傳這次補了哪些欄位（「表.欄位」）。"""
    added = []
    for table, cols in ADDED_COLUMNS.items():
        have = {r["name"] for r in db.rows(f"select name from pragma_table_info('{table}')")}
        for name, decl in cols:
            if name not in have:
                db.query(f"alter table {table} add column {name} {decl}")
                added.append(f"{table}.{name}")
    return added


def migrate_offers_categories(db, root: Path = ROOT) -> bool:
    """2026-11-12 加了「特賣會」「贈品小樣」：SQLite 改不了舊表的 check，所以照 schema.sql 新建 offers_v2、整批搬過去、
    確認筆數一樣才刪舊表、改名。中途斷掉也救得回來：下次跑看到 offers_v2 還在，就接著做完（或丟掉沒搬完的）。
    沒有外鍵指到 offers，刪表不會連帶刪收藏。真的出事還有 D1 的 Time Travel（30 天內可還原）。回傳有沒有搬。"""
    tables = {r["name"] for r in db.rows("select name from sqlite_master where type = 'table' and name in ('offers', 'offers_v2')")}
    if "offers_v2" in tables:
        n_old = db.rows("select count(*) as n from offers")[0]["n"] if "offers" in tables else 0
        if n_old == 0:            # 上次刪了舊表、還沒改名就斷了：接著改名
            if "offers" in tables:
                db.query("drop table offers")
            db.query("alter table offers_v2 rename to offers")
            return True
        db.query("drop table offers_v2")     # 上次還沒搬完：丟掉重來
    if "offers" not in tables:
        return False
    old_sql = db.rows("select sql from sqlite_master where type = 'table' and name = 'offers'")[0]["sql"] or ""
    from .kinds import KINDS
    from .extract import DEAL_TYPES
    if all(f"'{k}'" in old_sql for k in (*KINDS, *DEAL_TYPES)):      # 分類、優惠種類都在了，不用搬
        return False
    create = next(s for s in schema_statements(root) if s.lower().startswith("create table if not exists offers ("))
    db.query(create.replace("create table if not exists offers (", "create table offers_v2 (", 1))
    cols = [r["name"] for r in db.rows("select name from pragma_table_info('offers')")]
    new_cols = {r["name"] for r in db.rows("select name from pragma_table_info('offers_v2')")}
    keep = ", ".join(c for c in cols if c in new_cols)
    db.query(f"insert into offers_v2 ({keep}) select {keep} from offers")
    a = db.rows("select count(*) as n from offers")[0]["n"]
    b = db.rows("select count(*) as n from offers_v2")[0]["n"]
    if a != b:
        db.query("drop table offers_v2")
        raise D1Error(f"offers 搬家筆數對不上（{a} → {b}），先不動")
    db.query("drop table offers")
    db.query("alter table offers_v2 rename to offers")
    return True
