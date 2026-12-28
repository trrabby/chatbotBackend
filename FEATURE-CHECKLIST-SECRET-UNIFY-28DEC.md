# Client secret unification — 28 Dec 2026

Owner confusion: secret generated in Owner Portal was set in School Settings,
but Backend Routes connector secret was empty (403 on unified pull). It should
have been auto-set on generation. One secret everywhere from now on.

| # | Feature | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | Create client: generated client secret auto-set (encrypted) as Backend Routes connector secret, header `x-chatbot-client-secret`, recommended preset seeded | dev.service createClient + syncGeneratedClientSecret | tests/secret-unify.mjs | done |
| 2 | Regenerate/rotate: new secret updates client-secret hash AND connector secret together; shown once to paste into School/Shop Settings | dev.service rotateSecret | tests/secret-unify.mjs | done |
| 3 | Revoke clears connector secret too | dev.service revokeSecret | tests/secret-unify.mjs | done |
| 4 | Manual paste in Backend Routes (bot presets) becomes the client secret too (hash rebind) — never two diverging values | saveConnectorRoutes | tests/secret-unify.mjs | done |
| 5 | Client view reports connectorSecretSet + secretUnified (decrypt-compare, value never shown) | viewOf | tests/secret-unify.mjs | done |
| 6 | Clear labels: Owner create/rotate + Backend Routes field + memory guide say one secret, where to paste, auto-set | frontend owner/ops/memory-guide | frontend tests/build | done |
| 7 | Existing client (School): regenerate once in Owner Console → Client 360 → Key & security, paste shown value into School Settings → Chatbot client secret; Backend Routes already updated automatically | owner steps in report | owner live | done |

Licence keys added: none.
