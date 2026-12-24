"""設定好康通知的金鑰，只要跑一次：python tools/setup_push.py

產生一組推播金鑰。私鑰直接存進 GitHub Secrets（VAPID_PRIVATE_KEY），不顯示、不寫進檔案；
公鑰不是祕密，寫進 wrangler.toml 的 VAPID_PUBLIC_KEY。要先裝好 gh 並登入。
換掉金鑰的話，之前打開通知的人全部要重開，所以已經設過就不會再跑。
"""
import base64
import re
import subprocess
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

ROOT = Path(__file__).resolve().parent.parent


def b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def make_keys() -> tuple[str, str]:
    k = ec.generate_private_key(ec.SECP256R1())
    pub = k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return b64(k.private_numbers().private_value.to_bytes(32, "big")), b64(pub)


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    conf = ROOT / "wrangler.toml"
    text = conf.read_text("utf-8")
    if not re.search(r'^VAPID_PUBLIC_KEY = ""', text, re.M):
        print("已經設定過了，不用再跑。")
        return 1
    private, public = make_keys()
    r = subprocess.run(["gh", "secret", "set", "VAPID_PRIVATE_KEY"], input=private, text=True, cwd=ROOT)
    if r.returncode:
        print("沒存成功，什麼都沒改。先執行 gh auth login 登入 GitHub 再試一次。")
        return 1
    conf.write_text(re.sub(r'^VAPID_PUBLIC_KEY = ""', f'VAPID_PUBLIC_KEY = "{public}"', text, flags=re.M), "utf-8")
    print("設定好了。私鑰在 GitHub Secrets，公鑰寫進 wrangler.toml。接下來要把 wrangler.toml 推上線，通知開關才會出現。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
