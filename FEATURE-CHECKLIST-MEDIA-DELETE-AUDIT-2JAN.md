# Media/image delete audit — checklist (2 Jan 2027)

Licence keys added: **none**.

Audit findings (before fix):
- Media Library origin is local volume only (no S3/Cloudinary); bulk-delete
  unlinked bytes then deleted the DB row. DB failure after unlink left a
  broken row with no state in the result; a concurrent delete reported
  failure for an already-deleted file; settings copies of the URL were not
  reported; frontend showed only a failed count and deselected failures.
- ImageSearch `remove()` was a silent no-op for Cloudinary (and S3):
  expired Cloudinary images were never deleted but counted as removed.
  Expiry cleanup only knew the in-memory list (lost on restart); DB
  `image_search_logs` rows were never cleaned. S3 store fell back to local.
- Client delete removed only `ClientConfig`: media rows+bytes and image
  logs+origin files were orphaned.
- Memory documents store extracted text only (no origin file): delete
  removes entry + chunks (cascade) — no origin to clean. Verified, no change.

| # | Fix | Evidence | Test | Status |
|---|---|---|---|---|
| 1 | Media bulk-delete partial states: `fileRemoved` on failure, retry-safe message, concurrent already-deleted = success, settings-reference count, empty client folder cleanup | media.service | media-library test | done |
| 2 | Frontend: failed delete reasons shown, failed items stay selected for retry | media-library.tsx/logic | frontend logic test/build | done |
| 3 | Cloudinary destroy (signed) + S3 DeleteObject (SigV4) origin delete; failures throw, never counted removed; S3 store PUT so provider is real | ImageSearch/storage | media-delete test (mock fetch) | done |
| 4 | Expiry cleanup DB-driven: expired log rows → origin delete → row delete only on success, failure kept for retry; in-memory list pruned | imagesearch.service | media-delete test | done |
| 5 | Client delete cleans media + image origin/rows first; partial failure aborts client delete with clear 409, retry-safe | dev.service | media-delete test | done |
| 6 | Builds clean, stray .js scan, push backend (+frontend if changed), read-back | push output | — | done |
