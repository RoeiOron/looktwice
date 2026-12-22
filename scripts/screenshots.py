"""Loads dist/ as an unpacked extension in Chrome and screenshots the popup
for a few URLs into docs/. Usage: python3 scripts/screenshots.py"""

import os
import tempfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(ROOT, "docs")

SHOTS = {
    "popup-high.png": "https://steamcommunity.com.evil.xyz/login",
    "popup-homoglyph.png": "https://xn--rblox-jye.com/games",
    "popup-safe.png": "https://steamcommunity.com/market/",
}

os.makedirs(OUT, exist_ok=True)
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        tempfile.mkdtemp(),
        executable_path=os.environ.get("CHROME_PATH", p.chromium.executable_path),
        headless=True,
        args=[f"--disable-extensions-except={DIST}", f"--load-extension={DIST}", "--headless=new"],
    )
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    ext_id = sw.url.split("/")[2]
    print("extension id:", ext_id)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    for name, url in SHOTS.items():
        page.goto(f"chrome-extension://{ext_id}/popup.html?url={url}")
        page.wait_for_selector("#reasons li")
        page.set_viewport_size({"width": 364, "height": 600})
        page.locator("body").screenshot(path=os.path.join(OUT, name))
        print(name, "->", page.inner_text("#level"))
    print("page errors:", errors or "none")
    ctx.close()
