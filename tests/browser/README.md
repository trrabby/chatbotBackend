# Browser tests (optional, need Chromium)

Real-browser checks for the two things unit tests cannot see: the **admin console** and the **embedded widget on phone sizes**.

```
pip install playwright && playwright install chromium
npx tsc && node tests/browser/ui-server.mjs 5410 &   # the real app with an in-memory database
python3 tests/browser/console_test.py                  # sign-in, clients, WebCraft push, filters, drawer, pages, XSS, mobile menu
python3 tests/browser/embed_test.py                    # loads /embed/widget.js, checks margins + attach button at 320/360/390/1280 px
```
The port (5410) and the sign-in used (`developer` / `correct horse battery`) are fixed by `ui-server.mjs`; they exist only in that throw-away process.
