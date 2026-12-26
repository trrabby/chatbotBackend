# Renders the REAL widget in headless Chromium at phone/desktop sizes and checks the attach button is on screen.
# Needs: python3 + playwright (pip install playwright; playwright install chromium) and, in this folder, `npm i esbuild react react-dom`.
# Run:   python3 scenario.py ../../widget/ChatWidget.tsx check
import sys, json, shutil, subprocess, pathlib
from playwright.sync_api import sync_playwright
shutil.copy(sys.argv[1], "Widget.tsx"); tag = sys.argv[2]
pathlib.Path("entry.tsx").write_text('import React from "react"; import { createRoot } from "react-dom/client"; import ChatWidget from "./Widget"; createRoot(document.getElementById("root")!).render(<ChatWidget />);')
subprocess.run(["npx","esbuild","entry.tsx","--bundle","--outfile=bundle.js","--jsx=automatic","--define:process.env.NEXT_PUBLIC_CHATBOT_API_URL=\"http://chat.test/api\"","--define:process.env.NEXT_PUBLIC_CHATBOT_KEY=\"k\"","--log-level=error"], check=True)
MENU = [{"id":"shop_categories","label":"Shop by category","message":"Show me products"},{"id":"offers","label":"Today's offers","message":"offers"},{"id":"track_order","label":"Track my order","message":"Track my order"},{"id":"shipping","label":"Shipping","message":"shipping"}]
CFG = {"data": {"enabled": True, "imageSearchEnabled": True, "stockAlertsEnabled": True, "shoppingEnabled": True, "title": "Chat with us", "primaryColor": "#111827", "menu": MENU, "menuItems": MENU}}
SSE = "event: meta\ndata: " + json.dumps({"sessionId": "s1", "quickReplies": ["Tell me about this product", "I want to buy this", "Any offers running?"], "actions": MENU, "products": [], "hasMore": False}) + "\n\nevent: token\ndata: " + json.dumps({"text": "Sure! Here is a reasonably long answer that wraps over a few lines on a small phone screen."}) + "\n\nevent: done\ndata: " + json.dumps({"reply": "Sure! Here is a reasonably long answer that wraps over a few lines on a small phone screen."}) + "\n\n"
H = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"}
def route(r):
    u = r.request.url
    if r.request.method == "OPTIONS": return r.fulfill(status=204, headers=H)
    if "/chat/stream" in u: return r.fulfill(status=200, content_type="text/event-stream", headers=H, body=SSE)
    return r.fulfill(status=200, content_type="application/json", headers=H, body=json.dumps(CFG))
out = []
with sync_playwright() as p:
    b = p.chromium.launch()
    for w, h, label in [(320, 568, "phone, no keyboard"), (320, 320, "phone + KEYBOARD open"), (360, 340, "phone + KEYBOARD open"), (375, 667, "phone, no keyboard"), (1280, 800, "desktop")]:
        ctx = b.new_context(viewport={"width": w, "height": h}, has_touch=(w < 500), is_mobile=(w < 500)); pg = ctx.new_page()
        pg.add_init_script("window.webkitSpeechRecognition = function(){ this.start=()=>{}; };"); pg.route("http://chat.test/**", route)
        pg.set_content('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div></body></html>')
        pg.add_script_tag(path="bundle.js"); pg.wait_for_selector("button[aria-label='Open chat']"); pg.click("button[aria-label='Open chat']"); pg.wait_for_timeout(450)
        pg.fill("form textarea", "hello"); pg.press("form textarea", "Enter"); pg.wait_for_timeout(900)
        # start a quoted reply by swiping the answer right (no reply button exists)
        box = pg.locator(".cb-msgwrap").last.bounding_box()
        pg.mouse.move(box["x"] + 30, box["y"] + box["height"] / 2); pg.mouse.down()
        pg.mouse.move(box["x"] + 110, box["y"] + box["height"] / 2, steps=12); pg.mouse.up(); pg.wait_for_timeout(350)
        info = pg.evaluate("""(() => { const vh = window.innerHeight; const f = document.querySelector('form'); const clip = document.querySelector('[aria-label=\"Search by picture\"]'); const r = clip ? clip.getBoundingClientRect() : null;
          return { vh, vw: window.innerWidth, clip: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) } : null, formBottom: Math.round(f.getBoundingClientRect().bottom), inputW: Math.round(document.querySelector('form textarea').getBoundingClientRect().width) }; })()""")
        c = info["clip"]; ok = bool(c) and c["top"] >= 0 and c["bottom"] <= info["vh"] and c["left"] >= 0 and c["left"] + c["w"] <= info["vw"] and c["w"] >= 32
        out.append(f"{label:24s} {w}x{h}: attach {'VISIBLE' if ok else 'NOT VISIBLE'} {c} | form bottom {info['formBottom']} of {info['vh']} | input width {info['inputW']}px")
        pg.screenshot(path=f"sc_{tag}_{w}x{h}.png"); ctx.close()
    b.close()
print("\n".join(out))
