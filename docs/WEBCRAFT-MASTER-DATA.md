# WebCraft Master Data — own-site chatbot memory

> Mirror of `OWN_KNOWLEDGE_SEED` (seed version 2) in
> `src/app/modules/Platform/own-client.ts`. The same chatbot (clientID
> `webcraft-chatbot`, admin-only, **no licence key**) runs on
> **webcraft.com.bd**, **www.webcraft.com.bd** and
> **chatbot.webcraft.com.bd** — same memory, presets, settings and lead
> capture everywhere. Edit the seed + bump the version to change answers;
> owner edits in the Owner Console are preserved across re-seeds
> (`metadata.ownerEdited`), manual entries are never touched.
> Categories: About, Expertise, Products, Pricing, Process, FAQ, Contact. Entries: 14.

## Embed on the WebCraft website (frontend)

Same snippet as the chatbot site — add once in the WebCraft frontend
layout (public clientID, domain allowlist is the guard):

```html
<script src="https://chatbotapi.webcraft.com.bd/embed/widget.js" data-chatbot-key="webcraft-chatbot" data-api-url="https://chatbotapi.webcraft.com.bd/api" async></script>
```

Allowed domains: webcraft.com.bd, www.webcraft.com.bd, chatbot.webcraft.com.bd, localhost, 127.0.0.1.
Public settings: title "WebCraft", Bengali-first greeting, informative
preset lines (products, elite-pricing, process, contact, callback), lead capture on.

## Knowledge entries (verbatim seed)

### [About] About WebCraft — what WebCraft does

`seedKey: about-webcraft`

WebCraft builds and runs custom software for the Bangladeshi market. Instead of handing over software and leaving, WebCraft does everything for the client: planning, building, setup, hosting, operation, support and ongoing improvement — so the client just uses a working system.

WebCraft's products include Elite Store (e-commerce), School Management software, Apartment Owner OS (apartment/flat owner management), the WebCraft Chatbot platform, and the WebCraft platform itself for project, licence, billing and client-portal management. Every product is Bengali-first with English support, built around how Bangladeshi businesses actually work — bKash/Nagad payments, courier delivery, Bangla communication with customers, parents and tenants.

Website: webcraft.com.bd. To talk to WebCraft, use the contact page: webcraft.com.bd/contact — or leave your name, phone and email right here in the chat and the team will contact you.

বাংলা: WebCraft বাংলাদেশি বাজারের জন্য কাস্টম সফটওয়্যার তৈরি করে এবং নিজেই সেটআপ, হোস্টিং, পরিচালনা ও সাপোর্টের দায়িত্ব নেয় — ক্লায়েন্ট শুধু তৈরি সিস্টেম ব্যবহার করেন। পণ্যের মধ্যে আছে Elite Store (ই-কমার্স), স্কুল ম্যানেজমেন্ট সফটওয়্যার, Apartment Owner OS এবং WebCraft Chatbot। যোগাযোগ: webcraft.com.bd/contact — অথবা এখানেই নাম, ফোন ও ইমেইল রেখে যান।

### [Expertise] WebCraft expertise and services

`seedKey: expertise`

What WebCraft is expert in:

- E-commerce systems for Bangladeshi shops: online storefront, multivendor selling, point-of-sale (POS), bKash/Nagad and other local payments, courier integration, flash sales, coupons and offers.
- School management software: student safety (Safe Arrival & Pickup Guardian), admission, fees/invoices and dues, attendance and results.
- Apartment owner management: rent and expense tracking, owner approvals and monthly statements for owners at home or abroad.
- AI chatbot platforms: one platform serving many businesses, each with its own knowledge, channels (website, Facebook, WhatsApp) and settings.
- Licence and project administration: feature-based licensing, billing, client portal, support tickets, renewals and backups.
- Bengali-first software: Bangla interface and communication first, English alongside — made for Bangladeshi users, not translated as an afterthought.
- Managed hosting, support, backups and security: WebCraft sets up and operates the system, keeps backups, applies security practices (encrypted secrets, role-based access, audit logs) and supports the client after launch.

বাংলা: WebCraft-এর দক্ষতা — ই-কমার্স (স্টোরফ্রন্ট, মাল্টিভেন্ডর, POS, বিকাশ/নগদ পেমেন্ট, কুরিয়ার, ফ্ল্যাশ সেল), স্কুল ম্যানেজমেন্ট, অ্যাপার্টমেন্ট মালিকদের সিস্টেম, AI চ্যাটবট প্ল্যাটফর্ম, লাইসেন্স ও প্রজেক্ট প্রশাসন, বাংলা-প্রথম সফটওয়্যার, এবং ম্যানেজড হোস্টিং, সাপোর্ট, ব্যাকআপ ও নিরাপত্তা।

### [Products] Elite Store — e-commerce software

`seedKey: product-elite-store`

Elite Store is WebCraft's e-commerce software for Bangladeshi online shops. WebCraft sets it up, hosts it and operates it with you — you run your shop, WebCraft runs the technology.

What Elite Store includes:
- Online storefront for your products, with categories, variants (size/colour), stock and offers.
- Multivendor selling — other sellers can sell through your store.
- POS (point of sale) for your physical shop counter, connected with the online store.
- Local payments: bKash, Nagad and cash on delivery, alongside other payment options.
- Courier integration for delivery across Bangladesh, with order tracking for customers.
- Flash sales, coupons and promotional offers to run campaigns.
- Analytics and accounting: sales reports, behaviour insights and accounts so you know how the business is doing.
- Fraud protection helpers for risky/fake orders, a common problem in Bangladeshi e-commerce.
- Built-in AI chatbot that answers customers 24/7 with live price, stock, delivery and flash-sale information, product search by photo, and problem/need-to-product suggestion.

Pricing is in the Elite Store pricing entry — ask "Elite Store pricing". To start, contact WebCraft at webcraft.com.bd/contact or leave your details here.

বাংলা: Elite Store হলো বাংলাদেশি অনলাইন শপের জন্য WebCraft-এর ই-কমার্স সফটওয়্যার — স্টোরফ্রন্ট, মাল্টিভেন্ডর, POS, বিকাশ/নগদ পেমেন্ট, কুরিয়ার, ফ্ল্যাশ সেল, কুপন, অ্যানালিটিক্স ও হিসাব, ফ্রড সুরক্ষা এবং AI চ্যাটবটসহ। সেটআপ, হোস্টিং ও পরিচালনা WebCraft-ই করে।

### [Pricing] Elite Store pricing

`seedKey: pricing-elite-store`

Elite Store pricing (replanned 2 Jan 2027; WebCraft sets up, hosts and operates the store for you):

Subscription (monthly, promotional — promo rate holds first 6 months, then regular price; hosting, free subdomain, backups, security updates and support included; custom domain renewal is yours):
- Elite Start: ৳799/month promo (regular ৳1,000; up to 1,000 products, 5 GB)
- Elite Pro: ৳2,000/month promo (regular ৳2,500; (unlimited products/vendors, 12.5 GB, POS, 24/7 AI chatbot, multi-vendor, priority support)

One-time (promotional, valid 1 year with features/terms unchanged; no monthly platform fee; own or WebCraft-managed hosting; first year hosting/updates/backups/support included; from second year managed-hosting renewal Elite Start ৳5,500/year, Elite Pro ৳6,500/year — rates may change with hosting costs, notified before renewal):
- Elite Start: ৳24,000 one-time promo (regular ৳30,000; no product limit)
- Elite Pro: ৳60,000 one-time promo (regular ৳80,000; no product limit)

Custom features are built on request at additional cost. Your domain and business data remain yours and exportable. Source code is not included in any package.

Other products (same promo/hosting terms): School Start ৳499/month (regular ৳700) or ৳24,000 one-time (regular ৳30,000), up to 500 students; School Shine ৳1,200/month (regular ৳1,500) or ৳32,000 one-time (regular ৳40,000), unlimited students; yearly managed hosting from year 2 Start ৳5,500 / Shine ৳6,500. Apartment Owner OS ৳599/building/month first 6 months (regular ৳1,000, all features, no apartment/tenant/caretaker limits) or ৳24,000 one-time (regular ৳30,000); yearly managed hosting from year 2 ৳5,000/year. AI Assistant Chatbot (owner confirmed final): monthly ৳500 / ৳999 / ৳1,999, one-time ৳10,000; one-time managed-hosting renewal from year 2 is ৳1,000/year.

Tell us about your business and WebCraft will recommend the right option — contact webcraft.com.bd/contact or leave your name, phone and email here.

বাংলা: Elite Store — মাসিক (প্রোমো, প্রথম ৬ মাস, হোস্টিং/ফ্রি সাবডোমেইন/ব্যাকআপ/আপডেট/সাপোর্টসহ): Elite Start ৳৭৯৯/মাস প্রোমো (সাধারণ ৳১,০০০), Elite Pro ৳২,০০০/মাস প্রোমো (সাধারণ ৳২,৫০০)। এককালীন (প্রোমো ১ বছর, মাসিক ফি নেই, প্রথম বছর হোস্টিংসহ, দ্বিতীয় বছর থেকে Start ৳৫,৫০০/বছর, Pro ৳৬,৫০০/বছর): Start ৳২৪,০০০ প্রোমো (সাধারণ ৳৩০,০০০), Pro ৳৬০,০০০ প্রোমো (সাধারণ ৳৮০,০০০)। কোনো প্যাকেজেই সোর্স কোড নেই। School Start ৳৪৯৯/মাস বা ৳২৪,০০০, Shine ৳১,২০০/মাস বা ৳৩২,০০০; Apartment ৳৫৯৯/ভবন/মাস বা ৳২৪,০০০। চ্যাটবট মাসিক ৳৫০০ / ৳৯৯৯ / ৳১,৯৯৯, এককালীন ৳১০,০০০; এককালীনে দ্বিতীয় বছর থেকে হোস্টিং ৳১,০০০/বছর।

### [Products] School Management software

`seedKey: product-school`

WebCraft's School Management software is built for Bangladeshi schools, Bengali-first, with student safety at its centre.

Highlights:
- Safe Arrival & Pickup Guardian — the flagship: the school and guardians know when a student has arrived safely and who picked them up, so no child is unaccounted for.
- Admission management, including admission circulars and applications.
- Invoices and dues: fees, invoices and outstanding dues tracked in one place, so the office always knows who has paid and who has not.
- Attendance and results management for classes and exams.
- Role-based access: each person (admin, teacher, office, guardian, board) sees only what their role and scope allow, with an audit log of changes.

WebCraft sets up, hosts and supports the system. Pricing depends on the school's size and needs — contact webcraft.com.bd/contact for a quote, or leave your details here.

বাংলা: WebCraft-এর স্কুল ম্যানেজমেন্ট সফটওয়্যার বাংলা-প্রথম, যার কেন্দ্রে শিক্ষার্থীর নিরাপত্তা — Safe Arrival & Pickup Guardian দিয়ে শিক্ষার্থী নিরাপদে পৌঁছেছে কিনা এবং কে তাকে নিয়ে গেছে তা জানা যায়। এছাড়া ভর্তি, বেতন/ইনভয়েস ও বকেয়া, উপস্থিতি ও ফলাফল ব্যবস্থাপনা আছে। মূল্য স্কুলের প্রয়োজন অনুযায়ী কোট করা হয়।

### [Products] Apartment Owner OS

`seedKey: product-apartment`

Apartment Owner OS is WebCraft's software for apartment/flat owners — built owner-first, especially for owners who live abroad (probashi owners) and cannot watch their building every day.

What it does:
- Rent tracking with tenant confirmation, so the owner sees rent actually received, not just claimed.
- Expense tracking with voucher photos, so every building expense has proof attached.
- Owner approval for larger expenses — spending above a limit the owner sets needs the owner's approval first.
- A monthly net statement: rent in, expenses out, net amount — clear and ready to check from anywhere.
- Audit log of who did what, so the manager's work is transparent to the owner.

WebCraft sets up, hosts and supports the system. Pricing depends on your building — contact webcraft.com.bd/contact for a quote, or leave your details here.

বাংলা: Apartment Owner OS ফ্ল্যাট/অ্যাপার্টমেন্ট মালিকদের জন্য — বিশেষ করে প্রবাসী মালিকদের জন্য। ভাড়া আদায় ভাড়াটিয়ার নিশ্চিতকরণসহ, ভাউচার ছবিসহ খরচের হিসাব, বড় খরচে মালিকের অনুমোদন এবং মাসিক নেট স্টেটমেন্ট — দূরে থেকেও সবকিছু পরিষ্কার দেখা যায়। মূল্য ভবন অনুযায়ী কোট করা হয়।

### [Products] WebCraft Chatbot platform — what it is

`seedKey: what-is`

WebCraft Chatbot is one chatbot platform that serves many clients — each shop, school, apartment or other business gets its own portal, knowledge base, settings, channels and licence on one deployment, fully isolated from every other client. This very chatbot on the WebCraft website runs on it.

Customers ask in Bangla or English — on the website widget, Facebook Messenger / Page comments, or WhatsApp — and the bot answers from live client data first (for a shop: products, price, stock, shipping, flash sales, orders), the client's own knowledge base second, and cached web facts only where allowed. The AI composes the answer from those facts alone; it never invents prices, stock, dates or reviews.

Current core strengths: 24/7 chatbot answers with live price, stock, delivery and flash-sale information; product search by photo; and problem/need-to-product suggestion — a customer describes their problem or need and the bot suggests matching products from the shop's real catalogue. Further capabilities (for example shopping in chat, Messenger ordering, comment auto-reply, returns/exchange, lead capture) depend on the client's licence and setup — ask WebCraft what fits your business.

Pricing depends on your setup — contact webcraft.com.bd/contact for a quote.

বাংলা: WebCraft Chatbot একটি প্ল্যাটফর্ম যেখানে প্রতিটি ব্যবসার নিজের পোর্টাল, নলেজ বেস, সেটিংস ও চ্যানেল থাকে। বর্তমান মূল শক্তি: ২৪/৭ লাইভ দাম, স্টক, ডেলিভারি ও ফ্ল্যাশ-সেল তথ্যসহ উত্তর, ছবি দিয়ে পণ্য খোঁজা, এবং সমস্যা/প্রয়োজন থেকে পণ্য সাজেশন। দাম, স্টক বা ডেলিভারির তথ্য কখনো বানিয়ে বলা হয় না।

### [Products] Chatbot channels and features

`seedKey: channels-features`

Chatbot channels: website widget (served by the chatbot itself, so every site always runs the deployed version), Facebook Messenger and Page comments per client, and WhatsApp per client (with template support and the 24-hour customer-service window guard). Channel tokens are encrypted at rest.

Features depend on the client's licence. The platform supports, where licensed: search by picture, shopping in chat (cart, totals including shipping, coupons, checkout link), answers from real reviews, paid gift wrapping charged by the shop server as an order line (never free), returns and size/variant exchange after order verification, back-in-stock alerts, value-first optional lead capture that never blocks chat, and data exports per client.

Every client is isolated by its client key: settings, knowledge, leads, conversations, channel tokens and usage caps are per-client, the public widget key is protected by a domain allowlist and rate limiting, and secrets are never returned to a browser — only whether a secret is set.

বাংলা: চ্যানেল — ওয়েবসাইট উইজেট, ফেসবুক মেসেঞ্জার ও পেজ কমেন্ট, হোয়াটসঅ্যাপ। ফিচার ক্লায়েন্টের লাইসেন্স অনুযায়ী হয়। প্রতিটি ক্লায়েন্টের তথ্য সম্পূর্ণ আলাদা ও সুরক্ষিত থাকে।

### [Process] How the chatbot works (setup process)

`seedKey: how-it-works`

How WebCraft Chatbot works, step by step:

1. Your client is created with your domain — the chatbot only answers on your approved domain, so a copied client ID on another site is refused.
2. Knowledge/memory is added: manual entries, file upload (TXT/MD/PDF/DOCX), or website memory that reads your own website (including product routes) into the chatbot's memory. Price and stock are always re-fetched live before answering; memory only holds a dated snapshot for context.
3. Channels are connected per client: the website widget, your Facebook Page, and/or WhatsApp — each with its own encrypted tokens.
4. Install is easy: a script embed, an npm/React package, an SDK/CLI, a generic REST connector for non-shop businesses, or knowledge-only mode with no backend at all.
5. You manage everything from the client portal: dashboard with monthly usage vs cap, knowledge, settings within your licence, leads, conversations, unanswered questions (one click turns one into knowledge), channel status and a test-bot simulator.

Nothing about a client is hardcoded — endpoints and connection details are configuration-driven, so the same platform fits a shop, a school, an apartment business or any other business. WebCraft handles the setup with you.

বাংলা: ধাপগুলো — ডোমেইনসহ ক্লায়েন্ট তৈরি, নলেজ/মেমরি যোগ, চ্যানেল (ওয়েবসাইট, ফেসবুক, হোয়াটসঅ্যাপ) সংযোগ, সহজ ইনস্টল, তারপর ক্লায়েন্ট পোর্টাল থেকে সব ব্যবস্থাপনা। সেটআপে WebCraft পাশে থাকে।

### [Process] Chatbot licence modes: embedded, standalone, admin-only

`seedKey: licence-modes`

Each chatbot client has exactly one licence commander — never two:

- Embedded: the chatbot is sold as a feature inside a product project (for example Elite Store, School or Apartment software); the chatbot features live in that project's licence and there is no separate chatbot project.
- WebCraft standalone: the chatbot is sold as its own product; one WebCraft project handles billing and accountability, with a client-portal invite.
- Admin-only: no WebCraft billing at all; the client, licence, cap and invite are managed directly by the platform owner. This website's own chatbot runs this way.

The owner manages client features, monthly cap, rate limit, domain, channels, memory and settings in every mode. A licence push applies only status, billing, expiry and suspend — it never overwrites the owner's features, cap, domain or rate limit.

বাংলা: প্রতিটি চ্যাটবট ক্লায়েন্টের লাইসেন্স একটিমাত্র জায়গা থেকে নিয়ন্ত্রিত হয় — হয় মূল প্রজেক্টের ভেতরে ফিচার হিসেবে, নয়তো আলাদা পণ্য হিসেবে, নয়তো সরাসরি মালিকের ব্যবস্থাপনায়।

### [Products] The WebCraft platform — projects, licence, billing, portal

`seedKey: product-webcraft-platform`

Behind every WebCraft product sits the WebCraft platform itself — the system WebCraft uses to run client projects properly:

- Project management: every client project tracked in one place.
- Feature-based licensing: each project's features, limits and validity are controlled by its licence, so clients get exactly what their plan includes and upgrades are a settings change, not a rebuild.
- Billing and renewals: invoices, payments and renewal reminders, with manual payment options (bank, bKash, Nagad) reviewed by the team.
- Client portal: clients see their projects, invoices, renewals and support tickets, and can request help from one place.
- Support tickets: questions and problems tracked until resolved, nothing lost in chat threads.
- Backups and operations: scheduled backups and health monitoring of client systems, so problems are noticed early.

For clients this means one accountable partner: WebCraft builds, hosts, bills, supports and renews — everything through webcraft.com.bd.

বাংলা: WebCraft প্ল্যাটফর্ম দিয়ে সব ক্লায়েন্ট প্রজেক্ট, ফিচার-ভিত্তিক লাইসেন্স, বিলিং ও রিনিউয়াল, ক্লায়েন্ট পোর্টাল, সাপোর্ট টিকিট এবং ব্যাকআপ পরিচালিত হয় — ক্লায়েন্টের জন্য একটাই দায়িত্বশীল ঠিকানা: webcraft.com.bd।

### [Process] How WebCraft implements a project (process)

`seedKey: implementation-process`

How a WebCraft project is implemented, step by step:

1. Discovery: WebCraft first understands your business — what you sell or manage, how you work today, and where the manual process hurts. No software is proposed before the problem is clear.
2. Plan and checklist approval: the agreed plan is written as a clear feature checklist — every feature listed one by one — and you approve it before building starts, so there is no confusion later about what was promised.
3. Build row by row: features are built one by one from the checklist, each finished end-to-end (screen plus system behind it) before it counts as done — no half-built buttons.
4. Live test: before delivery, the full system is tested live the way real users will use it — each role (owner, staff, customer/parent/tenant) walks through their real tasks, and problems found are fixed before handover.
5. Managed deploy: WebCraft deploys the system on managed hosting, connects your domain, payments, courier or channels as needed, and makes sure backups and security are in place.
6. Training and support: your team is shown how to use the system, and WebCraft stays responsible for support, fixes and improvements after launch.
7. Renewal: licences and subscriptions renew through the client portal with reminders in advance — no surprise shutdowns.

বাংলা: WebCraft-এর কাজের ধাপ — প্রথমে ব্যবসা বোঝা, তারপর ফিচার চেকলিস্ট আকারে পরিকল্পনা ও আপনার অনুমোদন, চেকলিস্ট ধরে একে একে তৈরি, লাইভ টেস্ট, ম্যানেজড হোস্টিংয়ে ডিপ্লয়, প্রশিক্ষণ ও সাপোর্ট, এবং পোর্টাল থেকে সহজ রিনিউয়াল।

### [FAQ] Frequently asked questions

`seedKey: faq`

Q: What does WebCraft do?
A: WebCraft builds and runs custom software for Bangladeshi businesses — e-commerce (Elite Store), school management, apartment owner management, AI chatbot, and the platform behind them — including setup, hosting, operation and support.

Q: How much does Elite Store cost?
A: Elite Start ৳799/month promo (regular ৳1,000) or ৳24,000 one-time promo (regular ৳30,000); Elite Pro ৳2,000/month promo (regular ৳2,500) or ৳60,000 one-time promo (regular ৳80,000). Prices are promotional (subscription promo first 6 months, then regular; one-time promo valid 1 year). Subscription includes hosting, free subdomain, backups, updates and support. One-time has no monthly platform fee, first year hosting included, managed-hosting renewal from year 2 Start ৳5,500/year, Pro ৳6,500/year. Source code is not included in any package.

Q: What do the other products cost?
A: School Start ৳499/month or ৳24,000 one-time; School Shine ৳1,200/month or ৳32,000 one-time. Apartment Owner OS ৳599/building/month (first 6 months) or ৳24,000 one-time. Chatbot monthly ৳500 / ৳999 / ৳1,999, one-time ৳10,000 (one-time managed-hosting renewal from year 2: ৳1,000/year). Custom software is priced by requirement.

Q: Do I need technical knowledge?
A: No. WebCraft does the setup, hosting and operation, trains your team, and supports you after launch. You use the system; WebCraft runs the technology.

Q: Is the software in Bangla?
A: Yes — WebCraft products are Bengali-first with English alongside, and the chatbot answers customers in Bangla or English, in the customer's own language.

Q: Will the chatbot invent prices or stock?
A: No. Prices, stock, dates and reviews are read live from the client's own data and quoted verbatim; if a fact is not available, the bot says so honestly and can offer optional lead capture.

Q: How do I start?
A: Contact WebCraft at webcraft.com.bd/contact, or leave your name, phone and email here in the chat. First step is a discovery discussion, then a feature checklist for your approval before any building.

বাংলা সারসংক্ষেপ: WebCraft বাংলাদেশি ব্যবসার জন্য সফটওয়্যার তৈরি, সেটআপ, হোস্টিং ও পরিচালনা করে। Elite Store-এর মূল্য উপরে দেওয়া আছে; অন্য পণ্যের মূল্য প্রয়োজন অনুযায়ী। শুরু করতে webcraft.com.bd/contact-এ যোগাযোগ করুন অথবা এখানে তথ্য রেখে যান।

### [Contact] Talk to WebCraft / leave your details

`seedKey: contact-lead`

Want Elite Store, School Management, Apartment Owner OS, the chatbot, or custom software for your business — or need a person from WebCraft? Contact WebCraft through the website: webcraft.com.bd/contact. Or leave your name, phone and email right here in the chat and the team will contact you.

বাংলা: আপনার ব্যবসার জন্য WebCraft-এর কোনো পণ্য চাইলে webcraft.com.bd/contact-এ যোগাযোগ করুন, অথবা এখানেই নাম, ফোন ও ইমেইল রেখে যান — টিম আপনার সঙ্গে যোগাযোগ করবে।

## Unknowns — owner to fill (not invented in the seed)

- Exact office address — not stated anywhere in the seed; bot directs to webcraft.com.bd/contact.
- Phone / WhatsApp number for WebCraft itself — not stated; add here + seed when confirmed.
- Public email address — not stated; contact page + in-chat lead capture are the routes.
- Pricing for School Management, Apartment Owner OS, Chatbot and custom software — quote-via-contact until owner publishes numbers.
- Elite Store package-feature mapping — deliberately never attributed in bot answers (owner rule).
- Support hours / response-time promise — not claimed.
- Client names, testimonials, portfolio numbers — none claimed until owner approves public use.
- Trade licence / company registration details — not stated.
