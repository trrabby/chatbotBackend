# Platform recommended quick messages per business type — 27 Dec 2026

Bug: Platform settings held ONE global `chatbot_preset_lines` row. Applying
the School recommended set there gave school chips to shop/agency widgets,
and applying the next type overwrote the first — per-type sets could never
coexist. Reproduced before fix (school set on ecommerce + webcraft widgets).

| Row | Evidence | Status |
|---|---|---|
| Platform defaults stored per type `chatbot_preset_lines__<type>` (7 types, no migration); registry returns one entry per type with seeded defaults + source/businessType | tests/platform-preset-lines.mjs (41 checks) | done |
| Apply+save School, E-commerce and WebCraft/agency sets at platform — all persist side by side | platform-preset-lines: per-type save + reload | done |
| Widget public-config: school/ecommerce/agency each get only their type's platform set, `presetLinesSource: "platform"` (was blanket "client") | platform-preset-lines widget checks | done |
| Client's own saved set (owner per-client or Client Portal) wins over platform; portal shows inherited set + source, reset returns to platform type set | platform-preset-lines portal checks | done |
| Legacy global platform row: recognisable recommended set applies only to its type; legacy save from older dashboard redirects to that type's key, never leaks | platform-preset-lines legacy checks | done |
| Explicit platform `[]` = no quick messages for that type; platform appearance reset clears per-type rows, never a client's own set | platform-preset-lines | done |
| Explicit client save/reset wins verbatim (incl. another type's defaults); shop/.env seed self-heal preserved | preset-lines-orbit 102, school-quick 16/16 | done |
| Frontend: Platform settings shows one editor per type (only that type's recommended apply button), legacy global editor hidden when per-type entries exist; client/portal editor shows inherited/default note; active set recognised from backend seeded ids; real-estate set added (7 types) | frontend scripts/test-presets.mjs 51 pass, test-human-settings 67/67, tsc clean | done |
| Regression: phase3 presets/URLs | 111 checks passed | done |
| Licence keys added | none | — |

Precedence: client own saved set > platform set for effective business type
> classified legacy global row > seeded business-type defaults.
Deploy note: backend first, then frontend (older frontend platform save is
redirected per type by the new backend, so it also works during the gap).
