"""Run after npm run build with Python Playwright and Chromium available."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from mimetypes import guess_type

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
    page=browser.new_page()
    page.set_default_timeout(4000)
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    def route(r):
        if not r.request.url.startswith("http://local/"):
            errors.append(r.request.url)
            r.abort()
            return
        file=Path("dist")/(r.request.url[13:] or "index.html")
        if file.is_file():
            r.fulfill(path=file,content_type=guess_type(str(file))[0] or "application/octet-stream")
        else:
            r.fulfill(status=404)
    page.route("**/*",route)
    page.goto("http://local/")
    page.get_by_text("Booking example",exact=True).click()
    page.get_by_text("booking.confirmation",exact=False).first.wait_for()
    page.locator("input[type=file]").set_input_files("fixtures/handoff.json")
    page.get_by_text("handoff.parent",exact=False).first.wait_for()
    page.get_by_text("Game",exact=True).first.click()
    page.get_by_text("handoff.parent",exact=False).first.wait_for()
    page.get_by_text("Standard",exact=True).first.click()
    page.locator("input[type=file]").set_input_files("fixtures/review.jsonl")
    page.get_by_text("corrected · improved",exact=False).first.wait_for()
    page.get_by_text("unchanged · no_change",exact=False).first.wait_for()
    page.locator("input[type=file]").set_input_files("fixtures/handoff-report.json")
    page.get_by_text("missing_parent",exact=False).first.wait_for()
    assert not errors,errors
    print("Both views passed with all external requests blocked")
    browser.close()
