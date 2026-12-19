"""Run after npm run build with Python Playwright and Chromium available."""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from mimetypes import guess_type

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"),
        args=["--no-sandbox"],
    )
    page = browser.new_page()
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def route(r):
        if not r.request.url.startswith("http://local/"):
            errors.append(r.request.url)
            r.abort()
            return
        file = Path("dist") / (r.request.url[13:] or "index.html")
        if file.is_file():
            r.fulfill(
                path=file,
                content_type=guess_type(str(file))[0] or "application/octet-stream",
            )
        else:
            r.fulfill(status=404)

    page.route("**/*", route)
    page.goto("http://local/")
    page.get_by_text("Booking example", exact=True).click()
    page.get_by_text("booking.confirmation", exact=False).first.wait_for()
    page.locator("input[type=file]").set_input_files("fixtures/handoff.json")
    page.get_by_text("handoff.parent", exact=False).first.wait_for()
    page.get_by_text("Game", exact=True).first.click()
    page.get_by_text("handoff.parent", exact=False).first.wait_for()
    page.get_by_text("Standard", exact=True).first.click()
    page.locator("input[type=file]").set_input_files("fixtures/review.jsonl")
    page.get_by_text("corrected · improved", exact=False).first.wait_for()
    page.get_by_text("unchanged · no_change", exact=False).first.wait_for()
    page.locator("input[type=file]").set_input_files("fixtures/handoff-report.json")
    page.get_by_text("missing_parent", exact=False).first.wait_for()
    picker = page.locator("input[type=file]")
    example = page.get_by_text("Booking example", exact=True)
    # Control completion order without relying on disk speed or a timeout.
    page.evaluate("""() => {
        const original = File.prototype.text
        File.prototype.text = function () {
            if (this.name !== 'slow.json') return original.call(this)
            return new Promise(resolve => { window.completeRead = resolve })
        }
    }""")
    slow = {"name": "slow.json", "mimeType": "application/json", "buffer": b"{}"}
    picker.set_input_files(slow)
    page.get_by_text("Reading file", exact=True).wait_for()
    assert "missing_parent" not in page.locator("body").inner_text()
    example.click()
    page.evaluate("window.completeRead('bad')")
    booking = page.get_by_role("button").filter(has_text="booking.confirmation").first
    booking.wait_for()
    assert "Malformed JSON" not in page.locator("body").inner_text()
    picker.set_input_files(slow)
    picker.set_input_files("fixtures/booking.json")
    booking.wait_for()
    page.evaluate(
        "(text) => window.completeRead(text)", Path("fixtures/handoff.json").read_text()
    )
    page.evaluate(
        "() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())) )"
    )
    assert booking.is_visible()
    # Simulate a delayed health check that ignores the abort signal.
    page.evaluate("""() => {
        window.fetch = url => {
            if (!url.endsWith("/health")) throw Error("Unexpected stream request")
            return new Promise(resolve => {
                window.finishHealth = () => resolve(Response.json({auth_required: false}))
            })
        }
    }""")
    page.get_by_role("button", name="Live", exact=True).click()
    page.get_by_role("button", name="Connecting").wait_for()
    assert not booking.is_visible()
    picker.set_input_files("fixtures/handoff.json")
    page.get_by_text("handoff.parent", exact=False).first.wait_for()
    page.evaluate("window.finishHealth()")
    assert page.get_by_text("handoff.parent", exact=False).first.is_visible()
    picker.set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": b"bad"}
    )
    page.get_by_text("Malformed JSON at line 1").wait_for()
    assert "booking.confirmation" not in page.locator("body").inner_text()
    assert "handoff.parent" not in page.locator("body").inner_text()
    example.click()
    dialog = page.get_by_role("dialog", name="Event details")
    close = page.get_by_role("button", name="Close event details")

    def check_details(trigger, key):
        trigger.focus()
        page.keyboard.press(key)
        dialog.wait_for()
        assert "booking.confirmation" in dialog.inner_text()
        assert close.evaluate("el => el === document.activeElement")
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        assert trigger.evaluate("el => el === document.activeElement")

    check_details(booking, "Enter")
    page.get_by_text("Game", exact=True).first.click()
    marker = page.locator('svg g[role="button"]').first
    check_details(marker, "Space")
    check_details(marker, "Enter")
    assert not errors, errors
    print("Both views passed with all external requests blocked")
    browser.close()
