# School quick replies — 28 Dec 2026

| # | Feature | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | Contextual school pills after admission/fees/notices/classes/contact; answered topic hidden, primary next action first | suggest.ts topic sets | tests/school-quick-replies-context.mjs | done |
| 2 | Shaped pills, first filled primary, hidden while AI responding | widget ChatWidget.tsx | widget-display + build:widget | done |
| 3 | No raw public-info dump / duplicate cards when AI unavailable | answering.pipeline clean fallback + source filter | context test | done |
| 4 | "Fees" (and topic words) never captured as lead name; office-talk is contact | chat.service plausibleNameOnly guard | context test | done |
| 5 | Licence keys added | none | — | none |
