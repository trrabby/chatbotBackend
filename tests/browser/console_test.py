import json, sys, urllib.request
from playwright.sync_api import sync_playwright
B = "http://127.0.0.1:5410"; errs = []; log = []
def ok(c, m): log.append(("PASS " if c else "FAIL ") + m); assert c, m
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1360, "height": 860}); pg = ctx.new_page()
    pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e))); pg.on("console", lambda m: m.type == "error" and ("401" in m.text) or errs.append("console: " + m.text[:160]))
    pg.goto(B + "/admin"); pg.wait_for_selector(".login"); pg.screenshot(path="/tmp/ui_login.png")
    # wrong password → friendly error, no sign-in
    pg.fill("input[autocomplete=username]", "developer"); pg.fill("input[type=password]", "nope"); pg.click(".login button.primary"); pg.wait_for_selector(".note.bad:not(.hidden)")
    ok("Wrong username or password" in pg.inner_text(".note.bad"), "wrong password shows a clear message")
    pg.fill("input[type=password]", "correct horse battery"); pg.click(".login button.primary"); pg.wait_for_selector(".side")
    ok(pg.is_visible("text=Clients & licences"), "developer sees the Developer nav group")
    ok(pg.is_visible("text=Setup health"), "overview renders health checks"); pg.screenshot(path="/tmp/ui_overview.png")
    # create a manual client through the UI
    pg.click("text=Clients & licences"); pg.wait_for_selector("text=New client"); pg.click("button:has-text('New client')"); pg.wait_for_selector(".drawer")
    pg.fill("input[placeholder='e.g. Bella Boutique']", "Bella Boutique"); pg.click("button:has-text('Create client')"); pg.wait_for_selector("text=Client created")
    ok(pg.is_visible("text=NEXT_PUBLIC_CHATBOT_KEY=ck_"), "new client shows its key + env snippet once"); pg.screenshot(path="/tmp/ui_created.png"); pg.click("button:has-text('Done')")
    pg.wait_for_selector("tbody tr"); ok("Bella Boutique" in pg.inner_text("tbody"), "client appears in the table")
    # WebCraft pushes a licence for a NEW client (auto-provisioned) and for the existing one
    def push(body):
        r = urllib.request.Request(B + "/api/internal/license-sync", data=json.dumps(body).encode(), headers={"authorization": "Bearer wc-secret-key", "content-type": "application/json"}); return json.load(urllib.request.urlopen(r))
    ok(push({"clientKey": "webcraft-client-0001", "shopName": "Nila Store", "status": "PAST_DUE", "planType": "MONTHLY", "tier": "PRO", "validUntil": "2031-01-31T23:59:59Z", "chatbot": True, "chatbotImageSearch": True, "flashSale": True, "chatbotMonthlyMessages": 5000})["synced"], "WebCraft push accepted")
    push({"clientKey": "webcraft-client-0002", "shopName": "Expired Co", "status": "ACTIVE", "validUntil": "2020-01-01T00:00:00Z", "chatbot": True})
    pg.click("button:has-text('Refresh')"); pg.wait_for_function("document.querySelectorAll('tbody tr').length>=3")
    txt = pg.inner_text("tbody"); ok("Nila Store" in txt and "WebCraft" in txt, "WebCraft-pushed client auto-appears, marked WebCraft-managed")
    ok("Expired" in txt, "a past valid-until shows as Expired"); pg.screenshot(path="/tmp/ui_clients.png")
    # filter chip
    pg.click(".chip:has-text('Locked')"); ok(pg.locator("tbody tr").count() == 1, "'Locked' filter shows only the expired client"); pg.click(".chip:has-text('All')")
    # open the WebCraft-managed client: edit locked until 'Edit anyway'
    pg.click("tbody tr:has-text('Nila Store')"); pg.wait_for_selector(".drawer .tabs"); pg.wait_for_timeout(500); ok(pg.is_visible("text=Managed by WebCraft"), "managed banner shown")
    ok(pg.is_disabled("button:has-text('Save licence')"), "save is disabled while managed by WebCraft"); pg.screenshot(path="/tmp/ui_drawer_licence.png")
    pg.click(".drawer .switch span"); ok(not pg.is_disabled("button:has-text('Save licence')"), "'Edit anyway' unlocks editing")
    pg.click(".tabs button:has-text('Features')"); pg.wait_for_timeout(300); ok(pg.is_visible("text=Search by picture") and pg.is_visible("text=Other flags pushed by WebCraft"), "features + unknown WebCraft flags shown"); pg.screenshot(path="/tmp/ui_drawer_features.png")
    pg.click(".tabs button:has-text('Connect')"); ok(pg.is_visible("text=Client key") and pg.is_visible("text=WebCraft licence push"), "connect tab shows key + push example")
    pg.click(".tabs button:has-text('Danger zone')"); pg.click("button:has-text('Delete client')"); pg.wait_for_selector(".modal")
    ok(pg.is_disabled(".modal .solid-danger"), "delete needs the word DELETE typed"); pg.fill(".modal input", "DELETE"); ok(not pg.is_disabled(".modal .solid-danger"), "typing DELETE enables it")
    pg.click(".modal button:has-text('Cancel')"); pg.keyboard.press("Escape")
    # other pages
    for nav, probe in [("Leads", "Silk scarf"), ("Unanswered", "vegan leather"), ("Settings", "Window title"), ("System", "Developer login"), ("Exports", "Full backup")]:
        pg.click(f".nav a:has-text('{nav}')"); pg.wait_for_selector(f"text={probe}", timeout=8000); ok(True, f"{nav} page renders")
    pg.click(".nav a:has-text('Leads')"); pg.wait_for_selector("text=Silk scarf"); ok(pg.locator("img[src='x']").count() == 0, "customer-typed HTML in a lead is shown as text, not executed")
    pg.screenshot(path="/tmp/ui_leads.png"); pg.click(".nav a:has-text('Settings')"); pg.wait_for_selector("text=Window title"); pg.screenshot(path="/tmp/ui_settings.png")
    # mobile
    m = b.new_context(viewport={"width": 390, "height": 800}, has_touch=True, is_mobile=True); mp = m.new_page(); mp.on("pageerror", lambda e: errs.append("mobile pageerror: " + str(e)))
    mp.goto(B + "/admin"); mp.fill("input[autocomplete=username]", "developer"); mp.fill("input[type=password]", "correct horse battery"); mp.click(".login button.primary"); mp.wait_for_selector(".burger")
    ok(not mp.is_visible(".side.open"), "mobile: sidebar starts closed"); mp.click(".burger"); ok(mp.is_visible(".side.open"), "mobile: menu opens"); mp.screenshot(path="/tmp/ui_mobile.png")
    ow = mp.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"); ok(ow, "mobile: no horizontal page overflow")
    b.close()
print("\n".join(log)); print("JS errors:", errs or "none"); sys.exit(1 if errs else 0)
