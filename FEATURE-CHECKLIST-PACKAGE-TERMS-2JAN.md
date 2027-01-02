# Package terms alignment — 2 Jan 2027 replanned packages

Source: `~/workspace/context/packages/REPLANNED-PACKAGES-2027-01-02.md` (owner final).

| # | Feature | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | Advisor states displayed prices are promotional; subscription promo holds 6 months then regular price | mirror.service `packageTermsNote` | tests/package-terms-2jan.mjs | done |
| 2 | Subscription includes hosting + free subdomain + backups/security updates/support; custom domain renewal is client's | same | same | done |
| 3 | One-time: no monthly platform fee, own or WebCraft-managed hosting, first year hosting/updates/backups/support included, promo valid 1 year features/terms unchanged | same | same | done |
| 4 | Year-2 annual managed-hosting renewal per project (Chatbot ৳1,000/yr; Elite/School Start ৳5,500, Pro/Shine ৳6,500; Apartment ৳5,000); unknown product = no invented rate; rates may change, notified before renewal | same | same | done |
| 5 | Source-code licence never listed/card/recommended, even if CMS publishes it | sanitiseCards filter | same | done |
| 6 | No invented prices: advisor quotes only mirrored numeric prices; seed updated to replanned Elite Start/Pro, chatbot package prices not invented (quote via team) | own-client seed v3 | same + master-data | done |
| 7 | Claims current only: trial unproven dropped, gift/photo-search future-labelled (existing), AI guard carries terms + no-source + no-invented-price rules | cleanClaimText + guard | same | done |
| 8 | Domain/hosting payer question answered from replanned terms, not honest-unknown | domain topic | same (unit via terms note) | done |

Licence keys added: none.
