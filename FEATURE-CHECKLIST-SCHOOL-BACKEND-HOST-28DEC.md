# School backend host / unified route — 28 Dec 2026

Owner report: discovery tried `https://api.schoolapi.webcraft.com.bd/api/bot/public/all`.
Correct everywhere: `https://schoolapi.webcraft.com.bd/api/bot/public/all`
(Backend base URL = `https://schoolapi.webcraft.com.bd`, route path = `/api/bot/public/all`).
Licence keys added: none.

| # | Feature | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | Discovery from `schoolapi…` host preserves it exactly; never derives `api.schoolapi…` | deriveBackendCandidates | pure candidate test | done |
| 2 | Discovery from `schoolos…` derives only `schoolapi…` unified route (+ same host when robots allows) | deriveBackendCandidates | pure candidate test | done |
| 3 | Configured backendBaseUrl tried first; derivation only from website host, never from a backend host | deriveBackendCandidates | pure candidate test | done |
| 4 | Stored/typed `api.<x>api…` host self-heals to `<x>api…` on connector save/load | connector.routes-config cleanUrl | normalise test | done |
| 5 | Full unified URL pasted into Backend base URL normalises to origin (no doubled path) | connector.routes-config | normalise + resolveRouteUrl test | done |
| 6 | School preset/defaults UI shows exact base + unified URL; placeholder is schoolapi | frontend ops + memory guide | frontend test + build | done |
| 7 | Existing school discovery suite still passes; typecheck/build clean | tests | run suites | done |
| 8 | Secret value paste field in Backend Routes (portal+owner), encrypted at rest, never shown; env name optional, not required for School | ops.tsx + connector.service/routes-config | payload + encrypted/header/view tests | done |
| 9 | Auth-failure guidance says paste secret value, not env var | ops-logic routeTestMessage | test-ops | done |
