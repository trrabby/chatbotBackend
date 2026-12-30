# Transcript fix — 30 Dec 2026 (licence keys: none)

| # | Feature | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | Language per message, not sticky: clear English after Bengali directive answers English; Banglish answers Roman Bangla; Bengali script answers Bengali. Language question does not lock future replies. | language.ts resolveReplyScript, chat.service | exact sequence test | done |
| 2 | Lead interest current, not stale: generic "একটি প্যাকেজ কিনতে চাই" never echoes stale স্কুল ওএস; "চ্যাটবট কিনতে চাই" interest = চ্যাটবট; stored sentence-as-name cleared. | chat.intent parseBuyTarget, leads plausibleLeadName, chat.service | exact sequence test | done |
| 3 | ৳1,000 feature ask answers only Starter (৳1,000/month) features, no all-package dump. | mirror.service amount-feature path | exact sequence test | done |
| 4 | Full Source License truth-flagged (confirm terms with team, not standard hosted package), never recommended. | mirror.service advisor line/pick | unit + sequence | done |
| 5 | No duplicate cards beside package/feature text summary; card titles/taglines deduped. | mirror payloadCards, widget | sequence + widget-display | done |
| 6 | Service answers/cards in reply language: BN reply does not show EN service features/taglines; duplicated service tagline dropped. | mirror service dedupe, widget feats | sequence | done |
