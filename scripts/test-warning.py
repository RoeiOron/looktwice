"""Browser smoke test, no external sites contacted. Requires Python Playwright and Chrome."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import re
from playwright.sync_api import sync_playwright, expect

DIST = Path(__file__).resolve().parent.parent / 'dist'
ORIGIN = 'http://looktwice-fixture.test/'

def badge(link_id):
    # The badge sits inside the link, or right after it when the link would clip it.
    return f'#{link_id} [data-looktwice-badge], #{link_id} + [data-looktwice-badge]'

HIGH = 'https://roblox.com.rewards.example.test/'
MEDIUM = 'https://roblex.test/'
SAFE = 'https://steamcommunity.com/'
WARNING_HEADING = re.compile(r'^This link opens example\.test')
HTML = f'''<!doctype html><meta charset="utf-8"><title>LookTwice offline test</title>
<style>body {{font:16px/1.6 system-ui;background:#f5f7fb;color:#192638;margin:0;padding:48px}}
main {{max-width:650px;background:white;padding:28px;border:1px solid #dae0e9;border-radius:12px}}
a {{color:#11447b}} li {{padding:7px 0}}</style>
<main><h1>LookTwice offline test</h1><p>These links use local test responses. No external site is contacted.</p><ul>
<li><a id="safe" href="{SAFE}">Official Steam Community</a></li>
<li><a id="medium" href="{MEDIUM}">Synthetic medium-risk link</a></li>
<li><a id="high" href="{HIGH}">Synthetic high-risk link</a></li>
<li><a id="new" target="_blank" href="{HIGH}">Synthetic high-risk link, new tab</a></li>
<li><a id="skip" href="mailto:demo@example.test">Email (not a web link)</a></li>
</ul></main>'''

with TemporaryDirectory() as profile, sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        profile, executable_path=os.environ.get('CHROME_PATH', p.chromium.executable_path),
        headless=True, viewport={'width': 1000, 'height': 760},
        args=[f'--disable-extensions-except={DIST}', f'--load-extension={DIST}', '--disable-background-networking'],
    )
    worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=5000)
    ext = worker.url.split('/')[2]
    ctx.set_default_timeout(3500)
    ctx.set_default_navigation_timeout(5000)
    page = ctx.pages[0]
    hits, errors = [], []
    ctx.on('weberror', lambda error: errors.append(str(error.error)))

    def offline(route):
        url = route.request.url
        hits.append(url)
        if url == ORIGIN:
            route.fulfill(status=200, content_type='text/html', body=HTML)
        elif url in (HIGH, MEDIUM, SAFE):
            route.fulfill(status=200, content_type='text/html', body='<h1>Local destination fixture</h1>')
        else:
            route.abort()

    ctx.route(lambda url: url.startswith(('http://', 'https://')), offline)
    page.goto(ORIGIN)
    expect(page.locator(badge('high'))).to_have_attribute('aria-label', 'LookTwice: High risk. This link opens example.test. Starts with "roblox.com" but the real site is example.test')
    expect(page.locator(badge('medium'))).to_have_count(1)
    expect(page.locator(badge('safe'))).to_have_count(0)
    expect(page.locator(badge('skip'))).to_have_count(0)
    page.evaluate("""url => { const a = document.createElement('a'); a.id = 'dynamic'; a.href = url;
    a.textContent = 'Dynamic fixture'; document.body.append(a); }""", HIGH)
    expect(page.locator(badge('dynamic'))).to_have_count(1)
    page.locator('#dynamic').evaluate('(a, url) => { a.href = url; }', SAFE)
    expect(page.locator(badge('dynamic'))).to_have_count(0)
    page.locator('#dynamic').evaluate('(a) => a.remove()')

    worker.evaluate("chrome.storage.sync.set({allowlist:['example.test']})")
    expect(page.locator(badge('high'))).to_have_count(0)
    worker.evaluate("chrome.storage.sync.remove('allowlist')")
    expect(page.locator(badge('high'))).to_have_count(1)

    shotdir = os.environ.get('LOOKTWICE_SCREENSHOTS')
    if shotdir:
        Path(shotdir).mkdir(parents=True, exist_ok=True)
        page.locator(badge('high')).hover()
        page.wait_for_timeout(400)
        page.screenshot(path=str(Path(shotdir) / 'looktwice-link-badges.png'), clip={'x': 0, 'y': 0, 'width': 800, 'height': 500})

    page.locator('#high').click()
    expect(page.get_by_role('heading', name=WARNING_HEADING)).to_be_visible()
    expect(page.locator('#hostname')).to_have_text('roblox.com.rewards.example.test')
    expect(page.locator('.ltw-seg--bait .ltw-seg-text')).to_have_text('roblox.com')
    expect(page.locator('.ltw-seg--real .ltw-seg-text')).to_have_text('example.test')
    assert page.url.startswith(f'chrome-extension://{ext}/warning.html#') and HIGH not in page.url and HIGH not in hits
    warning = page.url
    if shotdir:
        page.emulate_media(color_scheme='dark')
        page.screenshot(path=str(Path(shotdir) / 'looktwice-warning.png'), full_page=True)
        page.emulate_media(color_scheme='light')
    copied = ctx.new_page()
    copied.goto(warning)
    expect(copied.get_by_role('heading', name='This warning is no longer available')).to_be_visible()
    expect(copied.get_by_role('button', name='Continue anyway')).to_be_hidden()
    copied.close()
    page.get_by_role('button', name='Go back').click()
    expect(page).to_have_url(ORIGIN)
    assert HIGH not in hits

    page.locator('#high').focus()
    page.keyboard.press('Enter')
    expect(page.get_by_role('heading', name=WARNING_HEADING)).to_be_visible()
    page.locator('#continue').evaluate('button => button.click()')
    assert HIGH not in hits
    page.get_by_role('button', name='Continue anyway').click()
    expect(page).to_have_url(HIGH)
    # Continue is one-time: nothing was added to the trusted list and the badge is still there.
    assert worker.evaluate("chrome.storage.sync.get('allowlist').then(d => d.allowlist ?? [])") == []
    expect(page.get_by_role('heading', name='Local destination fixture')).to_be_visible()
    page.goto(ORIGIN)

    for clicks in ({}, {'button':'middle'}):
        with ctx.expect_page() as opened:
            page.locator('#new' if not clicks else '#high').click(**clicks)
        tab = opened.value
        expect(tab.get_by_role('heading', name=WARNING_HEADING)).to_be_visible()
        with tab.expect_event('close'):
            tab.get_by_role('button', name='Go back').click()
        expect(page).to_have_url(ORIGIN)
    assert hits.count(HIGH) == 1, hits

    # An expired warning can't continue, and clicking Continue makes no destination request.
    page.locator('#high').click()
    expect(page.get_by_role('heading', name=WARNING_HEADING)).to_be_visible()
    worker.evaluate("""async () => {
      const all = await chrome.storage.session.get(null);
      for (const [k, v] of Object.entries(all)) if (k.startsWith('warning:')) { v.openedAt = 0; await chrome.storage.session.set({[k]: v}); }
    }""")
    page.get_by_role('button', name='Continue anyway').click()
    expect(page.get_by_role('heading', name='This warning is no longer available')).to_be_visible()
    assert hits.count(HIGH) == 1, hits
    page.goto(ORIGIN)
    expect(page.locator(badge('high'))).to_have_count(1)

    # A badge that a fixed-width link would clip goes right after it, and leaves with it.
    page.evaluate("""url => { const a = document.createElement('a'); a.id = 'narrow'; a.href = url;
      a.textContent = 'Trade offer'; a.style.cssText = 'display:inline-block;width:90px;overflow:hidden;white-space:nowrap';
      document.body.append(a); }""", HIGH)
    expect(page.locator('#narrow + [data-looktwice-badge]')).to_have_count(1)
    expect(page.locator('#narrow [data-looktwice-badge]')).to_have_count(0)
    page.locator('#narrow').evaluate('(a) => a.remove()')
    expect(page.locator('[data-looktwice-badge]')).to_have_count(3)  # only the fixture's medium, high and new-tab links remain

    page.locator('#medium').click()
    expect(page).to_have_url(MEDIUM)
    page.goto(ORIGIN)
    page.locator('#safe').click()
    expect(page).to_have_url(SAFE)
    assert not errors, errors
    print('Chrome warning smoke test passed: badge tiers, dynamic links, clipped-badge placement and cleanup, allowlist, no early navigation, warning tab binding, go back, keyboard, explicit one-time continue (no trust added), expired warning cannot continue, new-tab and middle clicks, normal medium and safe navigation.')
    ctx.close()
