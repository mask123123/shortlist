import json,time,re
from pathlib import Path
from playwright.sync_api import sync_playwright

def fetch_kcl(url, path):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page()
        page.set_default_timeout(18000)
        page.goto(url,wait_until='domcontentloaded',timeout=45000)
        links = page.locator('a[href^="/study/postgraduate-taught/courses/"]')
        links.first.wait_for()
        results = {}
        for n in range(1,41):
            page.wait_for_timeout(1600)
            records = links.evaluate_all('(links) => links.map(a => [a.href, a.textContent.trim()])')
            print('KCL',n,len(records),records[0][1][:45],flush=True)
            if not records or any(link in results for link,name in records):
                raise RuntimeError('Invalid page or duplicate course')
            results.update(records)
            path.write_text(json.dumps(results,ensure_ascii=False))
            button = page.get_by_role('button',name='Next',exact=True)
            if not button.count() or not button.first.is_enabled():
                break
            consent=page.get_by_role('button',name=re.compile(r'Reject all|Decline all',re.I))
            if consent.count() and consent.first.is_visible():
                consent.first.click()
            button.first.click()
            page.wait_for_function('([sel,old]) => document.querySelector(sel)?.href && document.querySelector(sel).href !== old',arg=['a[href^="/study/postgraduate-taught/courses/"]',records[0][0]])
        browser.close()
