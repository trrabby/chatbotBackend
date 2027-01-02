# Media pattern for chatbot — checklist (2 Jan 2027)

Source pattern read: School `media.route.ts`/`media.service.ts` (storage-usage,
bulk-delete max 200, change-urls selected-only preview/apply, download),
School media page bulk bar (Download / Change URL / Delete selected),
`af-media-url-rewrite.ts` (no global rewrite, exact copies counted).
Adaptation: chatbot is multi-client — every file/route is clientKey-scoped;
storage cap is an owner/portal client setting (`client_storage_cap_mb`,
blank = unlimited), NOT a new licence key. Licence keys added: **none**.

| # | Feature | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | MediaFile model + additive migration, permanent (no auto-delete/expiry) | schema + migration | fresh DB migrate | done |
| 2 | Upload to volume dir `MEDIA_STORAGE_DIR` (default `storage/media`), magic-byte type check, 10 MB/file, public URL | media module | upload png/pdf, reject fake | done |
| 3 | Storage cap meter API: used bytes, cap MB, %, file count; upload blocked over cap with clear error, existing files never deleted | GET storage-usage | cap small → 413 | done |
| 4 | List/search/paginate own-client only; cross-client blocked | GET /media | two clients | done |
| 5 | Bulk select bottom bar: Download selected, Delete selected, Change URL | portal Media panel | rendered check | done |
| 6 | Bulk download (per-file attachment, original name) + bulk delete max 200, partial failures reported, audit | routes | HTTP | done |
| 7 | Change URL manual selected-only: preview counts/examples/old bases, apply selected only, exact settings copies updated, unselected untouched, no global rewrite | POST change-urls | HTTP | done |
| 8 | Pick-existing reuse: copy URL per file, URL stable | UI copy button | rendered | done |
| 9 | Volume docs: Dokploy mount, env vars, redeploy survival, Replace-missing note | README/docs | read | done |
| 10 | Tests + builds clean, stray .js scan, push both repos, licence keys none | test output | — | done |
