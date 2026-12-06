"""Submit the prepared GBIF download using account credentials from the environment.

Requires GBIF_USERNAME (not email) and GBIF_PASSWORD. Never saves credentials.
The official GBIF website can be used instead if the account is logged in there.
"""
import base64
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ENDPOINT = "https://api.gbif.org/v1/occurrence/download/request"


def main():
    username, password = os.environ.get("GBIF_USERNAME"), os.environ.get("GBIF_PASSWORD")
    if not username or not password:
        raise SystemExit("Set GBIF_USERNAME and GBIF_PASSWORD in the environment; do not pass them on the command line")
    request = json.loads((ROOT / "config/gbif-download-request.json").read_text())
    request["creator"] = username
    auth = base64.b64encode(f"{username}:{password}".encode()).decode()
    req = urllib.request.Request(ENDPOINT, data=json.dumps(request).encode(), headers={
        "Authorization": "Basic " + auth, "Content-Type": "application/json",
        "User-Agent": "FelidaeKnowledgeGraph/0.1 (academic source collection)"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            key = response.read().decode().strip()
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"GBIF rejected download request: HTTP {exc.code}") from None
    if not key or "/" in key or len(key) > 100:
        raise RuntimeError("Unexpected GBIF download key response")
    (ROOT / "reports/gbif-download-key.txt").write_text(key + "\n")
    print("Submitted GBIF download key:", key)


if __name__ == "__main__":
    main()
