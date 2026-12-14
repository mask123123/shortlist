"""Run with Python + Playwright against the local app on port 8017. No real Linq requests."""
from playwright.sync_api import sync_playwright

URL = "http://localhost:8017/workspace/?private=1"
PASSPHRASE = "browser-test-only"


def exercise(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 850})
    page.set_default_timeout(5000)
    errors, grants = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def local_only(route):
        req = route.request
        if req.url == "http://localhost:8017/api/sharing":
            if req.method == "POST":
                grants.append(req.post_data_json)
                return route.fulfill(json={"ok": True})
            return route.fulfill(json={"phone": "test"})
        if req.method == "POST":
            assert req.url == "http://localhost:8017/api/programs" and req.post_data_json == {}
        assert req.url.startswith("http://localhost:8017/")
        route.continue_()

    page.route("**/*", local_only)
    page.goto(URL)
    page.fill("#passphrase", PASSPHRASE)
    page.fill("#repeat", PASSPHRASE)
    page.click("#vault-form .primary")
    page.fill("[name=name]", "Test only")
    page.fill("[name=passport]", "TEST-PASSPORT")
    page.click("[data-section=contact]")
    page.fill("[name=address]", "Synthetic Street")
    page.click("[data-section=goals]")
    page.fill("[name=cvText]", "Local CV text")
    page.fill("[name=cv_summary]", "Work near Synthetic Street")
    page.click("#profile .primary")
    page.wait_for_selector("[data-pick]")

    def share():
        page.click("[data-action=share]")
        page.fill("#pair-code", "SL-" + "A"*32)
        page.check("[data-share=cv_summary]")
        page.click("#share-form [data-action=language]")
        assert page.is_checked("[data-share=cv_summary]")
        page.check("#consent")
        page.click("#share-form .primary")

    share()
    page.wait_for_selector("#share-form .error:not(:empty)")
    assert not grants
    page.click("#share-form [data-action=cancel]")
    page.click(".identity button")
    page.click("[data-section=goals]")
    page.fill("[name=cv_summary]", "Synthetic summary")
    page.click("#profile .primary")
    share()
    page.wait_for_selector("#share-form button.primary[data-action=cancel]")
    assert grants == [{"consent": True, "code": "SL-" + "A"*32, "fields": {"cv_summary": "Synthetic summary"}}]
    page.click("#share-form [data-action=cancel]")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    with page.expect_download() as download:
        page.click("[data-action=backup]")
    backup = download.value.path().read_bytes()
    assert all(v not in backup for v in (b"TEST-PASSPORT", b"Synthetic", b"Local CV", PASSPHRASE.encode()))
    page.click("[data-action=lock]")
    page.wait_for_selector("#passphrase")
    assert "Synthetic" not in page.content()
    page.fill("#passphrase", PASSPHRASE + "wrong")
    page.click("#vault-form .primary")
    page.wait_for_selector("#vault-form .error:not(:empty)")
    page.fill("#passphrase", PASSPHRASE)
    page.click("#vault-form .primary")
    page.wait_for_selector(".identity")
    assert "Test only" in page.inner_text(".identity")
    assert not errors
    page.close()

    restored = browser.new_page()
    restored.route("**/*", local_only)
    restored.goto(URL)
    restored.click("#vault-form summary")
    restored.set_input_files("#restore", {"name": "backup.json", "mimeType": "application/json", "buffer": backup})
    restored.fill("#passphrase", PASSPHRASE)
    restored.click("#vault-form .primary")
    restored.click(".identity button")
    assert restored.input_value("[name=passport]") == "TEST-PASSPORT"
    restored.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        for engine, width in [(playwright.chromium, 1440), (playwright.webkit, 390), (playwright.chromium, 320)]:
            with engine.launch() as browser:
                exercise(browser, width)
                print(engine.name, width, "passed")
