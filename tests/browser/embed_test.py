import json, sys, urllib.request
from playwright.sync_api import sync_playwright
B = "http://127.0.0.1:5410"
def call(m, p, body=None, tok=None):
    r = urllib.request.Request(B + p, method=m, data=json.dumps(body).encode() if body else None, headers={"content-type": "application/json", **({"authorization": "Bearer " + tok} if tok else {})}); return json.load(urllib.request.urlopen(r))
tok = call("POST", "/api/dev/login", {"username": "developer", "password": "correct horse battery"})["data"]["token"]
c = call("POST", "/api/dev/clients", {"shopName": "Embed Test Shop", "plan": "growth", "licenseStatus": "ACTIVE"}, tok)["data"]
res = []; errs = []
def ok(c_, m): res.append(("PASS " if c_ else "FAIL ") + m); assert c_, m
with sync_playwright() as p:
    b = p.chromium.launch()
    for w, h_, label in [(320, 568, "small phone"), (360, 640, "phone"), (390, 300, "phone, keyboard open"), (1280, 800, "desktop")]:
        ctx = b.new_context(viewport={"width": w, "height": h_}, has_touch=(w < 500), is_mobile=(w < 500)); pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.add_init_script("window.webkitSpeechRecognition = function(){ this.start=()=>{}; };")
        pg.set_content('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;font-family:sans-serif"><h1>My shop</h1></body></html>')
        pg.add_script_tag(url=f"{B}/embed/widget.js"); pg.wait_for_function("window.ChatbotWidget && window.ChatbotWidget.version")
        pg.evaluate(f"window.ChatbotWidget.mount({{ clientKey: '{c['clientKey']}', apiUrl: '{B}/api' }})"); pg.wait_for_selector("button[aria-label='Open chat']"); pg.click("button[aria-label='Open chat']"); pg.wait_for_selector("[data-chatbot-widget]"); pg.wait_for_timeout(600)
        m = pg.evaluate("""(() => { const panel = document.querySelector('[data-chatbot-widget]'); const r = panel.getBoundingClientRect(); const a = document.querySelector('[aria-label=\"Search by picture\"]'); const ar = a ? a.getBoundingClientRect() : null; const inp = document.querySelector('form input:not([type=file])').getBoundingClientRect();
          return { ver: panel.getAttribute('data-chatbot-widget'), vw: innerWidth, vh: innerHeight, L: Math.round(r.left), R: Math.round(innerWidth - r.right), T: Math.round(r.top), Bm: Math.round(innerHeight - r.bottom), radius: getComputedStyle(panel).borderTopLeftRadius,
                   attach: ar ? { x: Math.round(ar.left), y: Math.round(ar.top), w: Math.round(ar.width), bottom: Math.round(ar.bottom), right: Math.round(ar.right) } : null, inputLeft: Math.round(inp.left) }; })()""")
        ok(m["ver"] == "5.4.0", f"{label}: widget build 5.4.0 loaded from the chatbot's /embed script")
        ok(m["attach"] is not None and m["attach"]["w"] >= 36 and m["attach"]["y"] >= 0 and m["attach"]["bottom"] <= m["vh"] and m["attach"]["right"] <= m["vw"], f"{label}: attach button on screen ({m['attach']})")
        ok(m["attach"]["right"] <= m["inputLeft"], f"{label}: attach sits LEFT of the typing field")
        if w < 500: ok(m["L"] >= 10 and m["R"] >= 10 and m["T"] >= 10 and m["Bm"] >= 10, f"{label}: margins L{m['L']} R{m['R']} T{m['T']} B{m['Bm']} (≥10px) — not edge to edge"); ok(m["radius"] != "0px", f"{label}: rounded corners {m['radius']}")
        else: ok(m["R"] < 60 and m["Bm"] < 120, f"{label}: desktop keeps the floating corner window")
        pg.screenshot(path=f"/tmp/emb_{w}x{h_}.png"); ctx.close()
    b.close()
cl = [x for x in call("GET", "/api/dev/clients", None, tok)["data"] if x["id"] == c["id"]][0]
ok(cl["widget"] and cl["widget"]["version"] == "5.4.0" and not cl["widget"]["outdated"], "the console now shows this shop's widget version (5.4.0, current)")
print("\n".join(res)); print("page errors:", errs or "none"); sys.exit(1 if errs else 0)
