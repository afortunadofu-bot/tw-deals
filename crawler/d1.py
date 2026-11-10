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


def ensure_schema(db, root: Path = ROOT) -> None:
    """建資料表（全部 if not exists，重複跑不會清資料）。爬蟲、匯入、匯出開始前都先跑，誰先跑都不會撞到「沒有這張表」。"""
    for stmt in schema_statements(root):
        db.query(stmt)
