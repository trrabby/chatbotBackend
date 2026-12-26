/**
 * Phase 6 — golden question sets: 50 seeded questions per business type
 * (25 topics x English + Bangla/Banglish phrasing), each with seeded
 * expectations. Expectations are deliberately topic-level (answer kind +
 * any-of keywords in the reply or its citations), never exact wording:
 * the locked answering process composes its own unified answer, and a
 * golden run measures whether it found and used the right saved data.
 * A business with no saved knowledge for a topic FAILS that question —
 * that is the point: the failure becomes a FAQ/knowledge fix suggestion.
 */
import { normaliseBusinessType, type PresetBusinessType } from "../Presets/preset-lines";

export type GoldenBusinessType = PresetBusinessType; // ecommerce|informative|school|apartment|webcraft|real-estate|generic
export const GOLDEN_BUSINESS_TYPES: GoldenBusinessType[] =
  ["ecommerce", "informative", "school", "apartment", "webcraft", "real-estate", "generic"];

export interface GoldenQuestion {
  id: string;
  businessType: GoldenBusinessType;
  topic: string;
  language: "en" | "bn";
  question: string;
  expected: {
    /** AnsweringResult kinds that count as answering this question. */
    kinds: ("faq" | "answer")[];
    /** Reply (or a citation title) must contain at least one of these. */
    mustContainAny: string[];
    mustNotContain: string[];
  };
}

/* [topic, english question, bangla/banglish question, expected keywords] */
type Topic = [string, string, string, string[]];
const T = (rows: Topic[]): Topic[] => rows;

const TOPICS: Record<GoldenBusinessType, Topic[]> = {
  ecommerce: T([
    ["delivery-charge", "What is the delivery charge inside and outside Dhaka?", "Dhakar vitore delivery charge koto, baire koto?", ["delivery", "charge", "ডেলিভারি"]],
    ["delivery-time", "How many days does delivery take?", "Delivery pete koto din lagbe?", ["delivery", "days", "দিন"]],
    ["cash-on-delivery", "Do you offer cash on delivery?", "Cash on delivery ache ki?", ["cash on delivery", "cod", "ক্যাশ"]],
    ["payment-methods", "Which payment methods do you accept?", "Payment kivabe korte parbo, bkash ache?", ["payment", "bkash", "পেমেন্ট"]],
    ["return-policy", "What is your return policy?", "Product ferot dewar niyom ki?", ["return", "ফেরত"]],
    ["exchange", "Can I exchange a product for another size?", "Size bodli korte parbo ki?", ["exchange", "বদলি"]],
    ["refund", "How do I get a refund?", "Refund kivabe pabo?", ["refund", "রিফান্ড"]],
    ["order-track", "How can I track my order?", "Amar order track korbo kivabe?", ["track", "order", "অর্ডার"]],
    ["offers", "What offers or discounts are running now?", "Ekhon ki offer ba discount cholche?", ["offer", "discount", "অফার"]],
    ["coupon", "How do I use a coupon code?", "Coupon code kivabe use korbo?", ["coupon", "কুপন"]],
    ["product-price", "What is the price of your best selling product?", "Apnader best selling product er dam koto?", ["price", "দাম", "taka", "৳"]],
    ["stock", "Is this product in stock?", "Ei product ta stock e ache ki?", ["stock", "available", "আছে"]],
    ["size-guide", "Do you have a size guide?", "Size chart ache ki?", ["size", "সাইজ"]],
    ["warranty", "Do products come with a warranty?", "Product e warranty ache ki?", ["warranty", "ওয়ারেন্টি"]],
    ["authenticity", "Are your products original or authentic?", "Product gulo ki original?", ["original", "authentic", "আসল"]],
    ["bulk-order", "Do you give discounts for bulk or wholesale orders?", "Paikari ba bulk order e discount ache?", ["bulk", "wholesale", "পাইকারি"]],
    ["gift-wrap", "Can you gift wrap my order?", "Gift wrap kore dewa jabe ki?", ["gift", "গিফট"]],
    ["order-cancel", "How can I cancel my order?", "Order cancel korbo kivabe?", ["cancel", "বাতিল"]],
    ["address-change", "Can I change my delivery address after ordering?", "Order er por address change kora jabe?", ["address", "ঠিকানা"]],
    ["shop-location", "Where is your shop located?", "Apnader dokan kothay?", ["address", "location", "ঠিকানা"]],
    ["opening-hours", "What are your opening hours?", "Dokan kokhon khola thake?", ["open", "hours", "খোলা"]],
    ["contact", "How can I contact support?", "Support e jogajog korbo kivabe?", ["contact", "phone", "যোগাযোগ"]],
    ["damaged-product", "What if I receive a damaged product?", "Noshto product pele ki korbo?", ["damaged", "return", "নষ্ট"]],
    ["delivery-area", "Which areas do you deliver to?", "Kon kon elakay delivery den?", ["delivery", "area", "এলাকা"]],
    ["new-arrivals", "What new products arrived recently?", "Notun ki product esheche?", ["new", "নতুন", "product"]],
  ]),
  informative: T([
    ["services", "What services do you offer?", "Apnara ki ki service den?", ["service", "সেবা"]],
    ["pricing", "What is your pricing?", "Apnader price ba charge koto?", ["price", "pricing", "মূল্য"]],
    ["how-it-works", "How does your service work?", "Apnader service kivabe kaj kore?", ["work", "process", "কাজ"]],
    ["booking", "How can I book an appointment or consultation?", "Appointment ba consultation book korbo kivabe?", ["book", "appointment", "বুক"]],
    ["contact", "How can I contact you?", "Jogajog korar upay ki?", ["contact", "phone", "যোগাযোগ"]],
    ["location", "Where are you located?", "Apnader office kothay?", ["address", "location", "ঠিকানা"]],
    ["opening-hours", "What are your working hours?", "Office kokhon khola thake?", ["open", "hours", "খোলা"]],
    ["about", "Tell me about your organisation.", "Apnader protishthan somporke bolun.", ["about", "সম্পর্কে"]],
    ["experience", "How much experience do you have?", "Apnader oviggota koto bochorer?", ["experience", "years", "অভিজ্ঞতা"]],
    ["process-steps", "What are the steps to get started?", "Shuru korte ki ki step lagbe?", ["step", "start", "ধাপ"]],
    ["documents", "What documents do I need?", "Ki ki kagojpotro lagbe?", ["document", "কাগজ"]],
    ["payment", "How do I pay for the service?", "Payment kivabe korte hobe?", ["payment", "পেমেন্ট"]],
    ["refund-policy", "What is your refund or cancellation policy?", "Refund ba cancel er niyom ki?", ["refund", "cancel", "ফেরত"]],
    ["support", "Do you provide after-service support?", "Service er por support pabo ki?", ["support", "সাপোর্ট"]],
    ["coverage-area", "Which areas do you serve?", "Kon kon elakay service den?", ["area", "এলাকা"]],
    ["online-service", "Can I get the service online?", "Online e service newa jabe ki?", ["online", "অনলাইন"]],
    ["home-service", "Do you provide home service?", "Bashay eshe service den ki?", ["home", "বাসা"]],
    ["packages", "What packages do you have?", "Ki ki package ache?", ["package", "প্যাকেজ"]],
    ["discount", "Are there any discounts or offers?", "Kono discount ba offer ache ki?", ["discount", "offer", "ছাড়"]],
    ["guarantee", "Do you give any guarantee?", "Kono guarantee den ki?", ["guarantee", "গ্যারান্টি"]],
    ["team", "Who is on your team?", "Apnader team e kara achen?", ["team", "টিম"]],
    ["reviews", "What do customers say about you?", "Customer ra ki bole apnader somporke?", ["customer", "review", "মতামত"]],
    ["faq-common", "What do people ask most often?", "Manush shobcheye beshi ki jiggasha kore?", ["question", "প্রশ্ন"]],
    ["response-time", "How quickly do you respond?", "Koto taratari reply den?", ["respond", "reply", "উত্তর"]],
    ["privacy", "How do you protect my personal information?", "Amar tothyo kivabe nirapod rakhen?", ["privacy", "information", "তথ্য"]],
  ]),
  school: T([
    ["admission", "How can I get admission information?", "Vorti somporke jante chai.", ["admission", "ভর্তি"]],
    ["admission-date", "When does admission start and end?", "Vorti kokhon shuru ar shesh?", ["admission", "ভর্তি", "date"]],
    ["fees", "What are the monthly fees?", "Mashik beton ba fee koto?", ["fee", "বেতন", "taka", "৳"]],
    ["admission-fee", "What is the admission fee?", "Vorti fee koto?", ["admission", "fee", "ভর্তি"]],
    ["class-routine", "What is the class routine?", "Class routine ta ki?", ["routine", "রুটিন"]],
    ["school-hours", "What time does school start and end?", "School kokhon shuru ar chuti hoy?", ["school", "time", "সময়"]],
    ["transport", "Is school transport available?", "School transport ba bus ache ki?", ["transport", "bus", "পরিবহন"]],
    ["safe-arrival", "How does safe arrival and pickup work?", "Baccha neya-dewar nirapotta bebostha ki?", ["pickup", "guardian", "নিরাপত্তা"]],
    ["guardian-pickup", "Who can pick up my child from school?", "Amar baccha ke ke nite parbe school theke?", ["pickup", "guardian", "অভিভাবক"]],
    ["exam", "When are the exams held?", "Porikkha kokhon hobe?", ["exam", "পরীক্ষা"]],
    ["result", "How can I see my child's result?", "Bacchar result kivabe dekhbo?", ["result", "ফলাফল"]],
    ["attendance", "How is attendance taken?", "Hajira kivabe newa hoy?", ["attendance", "হাজিরা"]],
    ["leave", "How do I apply for my child's leave?", "Bacchar chuti r jonno kivabe abedon korbo?", ["leave", "ছুটি"]],
    ["uniform", "What is the school uniform?", "School uniform ki?", ["uniform", "ইউনিফর্ম"]],
    ["books", "Which books are used in each class?", "Kon class e ki boi porano hoy?", ["book", "বই"]],
    ["teachers", "Who are the teachers?", "Shikkhok kara achen?", ["teacher", "শিক্ষক"]],
    ["classes-offered", "Which classes do you offer?", "Kon kon class porano hoy?", ["class", "শ্রেণি"]],
    ["age-limit", "What is the age limit for admission?", "Vortir boyosh shima koto?", ["age", "বয়স"]],
    ["documents", "What documents are needed for admission?", "Vortir jonno ki ki kagoj lagbe?", ["document", "কাগজ"]],
    ["payment", "How can I pay the fees?", "Fee kivabe dite parbo?", ["pay", "fee", "পেমেন্ট"]],
    ["scholarship", "Are there scholarships or fee waivers?", "Britti ba fee maf ache ki?", ["scholarship", "বৃত্তি"]],
    ["notice", "Where can I see school notices?", "School er notice kothay dekhbo?", ["notice", "নোটিশ"]],
    ["holidays", "What is the holiday list?", "Chutir talika ki?", ["holiday", "ছুটি"]],
    ["contact-office", "How can I contact the school office?", "School office e jogajog korbo kivabe?", ["office", "contact", "যোগাযোগ"]],
    ["location", "Where is the school located?", "School ta kothay obosthito?", ["address", "location", "ঠিকানা"]],
  ]),
  apartment: T([
    ["rent-due", "How much rent and service charge is due?", "Amar vara ar service charge koto baki?", ["rent", "service charge", "ভাড়া"]],
    ["service-charge", "What does the service charge cover?", "Service charge e ki ki thake?", ["service charge", "সার্ভিস চার্জ"]],
    ["pay-rent", "How can I pay rent?", "Vara kivabe dite parbo?", ["pay", "rent", "ভাড়া"]],
    ["maintenance", "How do I request maintenance help?", "Flat e meramoter jonno kivabe janabo?", ["maintenance", "মেরামত"]],
    ["notice", "What is the latest notice?", "Shesh notice ta ki?", ["notice", "নোটিশ"]],
    ["visitor-rules", "What are the visitor and gate rules?", "Guest ba visitor er niyom ki?", ["visitor", "guest", "অতিথি"]],
    ["gate-entry", "How does gate entry work for residents?", "Gate diye dhokar niyom ki?", ["gate", "গেট"]],
    ["parking", "What are the parking rules?", "Parking er niyom ki?", ["parking", "পার্কিং"]],
    ["lift-generator", "Is there a lift and generator backup?", "Lift ar generator ache ki?", ["lift", "generator", "লিফট"]],
    ["water-gas", "What are the water and gas arrangements?", "Pani ar gas er bebostha ki?", ["water", "gas", "পানি"]],
    ["electricity", "How is the electricity bill calculated?", "Biddut bill kivabe hisab hoy?", ["electricity", "bill", "বিদ্যুৎ"]],
    ["flat-available", "Are any flats available for rent?", "Vara dewar moto flat khali ache ki?", ["flat", "available", "ফ্ল্যাট"]],
    ["flat-sale", "Are any flats available for sale?", "Bikrir jonno flat ache ki?", ["flat", "sale", "ফ্ল্যাট"]],
    ["owner-contact", "How can I contact the owner or manager?", "Malik ba manager er sathe jogajog kivabe?", ["manager", "owner", "যোগাযোগ"]],
    ["complaint", "How do I make a complaint?", "Ovijog kivabe janabo?", ["complaint", "অভিযোগ"]],
    ["security", "What security arrangements are there?", "Nirapotta bebostha ki ki ache?", ["security", "নিরাপত্তা"]],
    ["cctv", "Is there CCTV in the building?", "Building e CCTV ache ki?", ["cctv", "সিসিটিভি"]],
    ["cleaning", "How often are common areas cleaned?", "Common jayga koto din por por porishkar hoy?", ["clean", "পরিষ্কার"]],
    ["waste", "How is waste collected?", "Moyla kivabe newa hoy?", ["waste", "ময়লা"]],
    ["meeting", "When is the owners or residents meeting?", "Malik ba basindader meeting kokhon?", ["meeting", "মিটিং"]],
    ["rules", "What are the building rules for residents?", "Basindader jonno building er niyom ki?", ["rule", "নিয়ম"]],
    ["pet-policy", "Are pets allowed in the flat?", "Flat e posha prani rakha jabe ki?", ["pet", "পোষা"]],
    ["renovation", "Can I renovate or paint my flat?", "Flat rong ba meramot korte parbo ki?", ["renovat", "paint", "রং"]],
    ["move-in-out", "What is the move in and move out process?", "Flat e utha ba chharar niyom ki?", ["move", "ছাড়া"]],
    ["emergency", "Who do I call in an emergency?", "Joruri proyojone kake phone korbo?", ["emergency", "জরুরি"]],
  ]),
  webcraft: T([
    ["products", "What products and services does WebCraft offer?", "WebCraft er ki ki product ache?", ["webcraft", "product", "software"]],
    ["pricing", "What is the pricing of your packages?", "Apnader package er dam koto?", ["price", "package", "মূল্য", "৳"]],
    ["elite-store", "Tell me about Elite Store and its price.", "Elite Store somporke bolun, dam koto?", ["elite", "store"]],
    ["chatbot", "What does the chatbot do?", "Chatbot ki ki korte pare?", ["chatbot", "চ্যাটবট"]],
    ["chatbot-price", "What is the chatbot pricing?", "Chatbot er dam koto?", ["chatbot", "price", "৳"]],
    ["school-software", "Tell me about the school management software.", "School management software somporke bolun.", ["school", "স্কুল"]],
    ["apartment-software", "Tell me about Apartment Owner OS.", "Apartment Owner OS somporke bolun.", ["apartment", "অ্যাপার্টমেন্ট"]],
    ["monthly-one-time", "Is it monthly payment or one-time?", "Mashik naki ekkalin payment?", ["monthly", "one-time", "মাসিক"]],
    ["demo", "Can I see a demo?", "Demo dekhte parbo ki?", ["demo", "ডেমো"]],
    ["contact", "How can I contact WebCraft?", "WebCraft e jogajog korbo kivabe?", ["contact", "যোগাযোগ"]],
    ["delivery-time", "How long does it take to deliver a website?", "Website banate koto din lagbe?", ["deliver", "days", "দিন"]],
    ["hosting", "Do you provide hosting and domain?", "Hosting ar domain ki apnara den?", ["hosting", "domain", "হোস্টিং"]],
    ["support", "What support do you provide after delivery?", "Delivery r por support ki pabo?", ["support", "সাপোর্ট"]],
    ["payment", "How do I pay?", "Payment kivabe korte hobe?", ["payment", "পেমেন্ট"]],
    ["custom-software", "Do you build custom software?", "Custom software banan ki?", ["custom", "software"]],
    ["ecommerce-features", "What features does the e-commerce website have?", "E-commerce website e ki ki feature ache?", ["feature", "e-commerce"]],
    ["cod", "Does the shop support cash on delivery?", "Shop e cash on delivery ache ki?", ["cash on delivery", "cod"]],
    ["facebook-ads", "Does it work with Facebook ads and pixel?", "Facebook ads ar pixel kaj kore ki?", ["facebook", "pixel"]],
    ["messenger", "Can the chatbot reply on Messenger and WhatsApp?", "Chatbot Messenger ar WhatsApp e reply dey ki?", ["messenger", "whatsapp"]],
    ["licence", "How does the licence work?", "Licence bebostha kivabe kaj kore?", ["licence", "license", "লাইসেন্স"]],
    ["renewal", "How do I renew my package?", "Package renew korbo kivabe?", ["renew", "নবায়ন"]],
    ["training", "Do you provide training to use the software?", "Software chalano shikhiye den ki?", ["training", "ট্রেনিং"]],
    ["data-security", "Is my business data safe with you?", "Amar business er data nirapod thakbe ki?", ["data", "safe", "নিরাপদ"]],
    ["portfolio", "Which businesses use your software?", "Kara kara apnader software use kore?", ["business", "client"]],
    ["start-order", "How do I start an order?", "Order shuru korbo kivabe?", ["order", "start", "অর্ডার"]],
  ]),
  "real-estate": T([
    ["properties", "What properties are available now?", "Ekhon ki ki property available ache?", ["property", "available", "প্রপার্টি"]],
    ["areas", "Which areas do you have properties in?", "Kon kon elakay property ache?", ["area", "location", "এলাকা"]],
    ["price", "What are the property prices?", "Propertyr dam koto?", ["price", "taka", "মূল্য", "৳"]],
    ["flat-size", "What sizes of flats are available?", "Ki ki size er flat ache?", ["size", "sqft", "ফ্ল্যাট"]],
    ["bedrooms", "Do you have 3 bedroom flats?", "3 bedroom flat ache ki?", ["bedroom", "বেডরুম"]],
    ["bathrooms", "How many bathrooms does the flat have?", "Flat e koyta bathroom ache?", ["bathroom", "বাথরুম"]],
    ["location", "Where is this property located?", "Property ta kothay obosthito?", ["location", "address", "ঠিকানা"]],
    ["book-visit", "How can I book a property visit?", "Property visit book korbo kivabe?", ["visit", "book", "ভিজিট"]],
    ["visit-time", "When can I visit the property?", "Kokhon property dekhte parbo?", ["visit", "time", "ভিজিট"]],
    ["booking-money", "How much booking money is needed?", "Booking money koto lagbe?", ["booking", "taka", "বুকিং"]],
    ["installment", "Can I pay in installments?", "Kisti te payment kora jabe ki?", ["installment", "কিস্তি"]],
    ["loan", "Is a home loan available?", "Home loan pawa jabe ki?", ["loan", "লোন"]],
    ["handover", "When is the handover date?", "Handover kokhon hobe?", ["handover", "হস্তান্তর"]],
    ["ready-flat", "Are there ready flats available?", "Ready flat ache ki?", ["ready", "flat", "ফ্ল্যাট"]],
    ["ongoing-project", "What ongoing projects do you have?", "Choloman project ki ki ache?", ["project", "প্রকল্প"]],
    ["plot", "Do you sell plots or land?", "Plot ba jomi bikri koren ki?", ["plot", "land", "জমি"]],
    ["documents", "What documents are needed to buy?", "Kinte ki ki kagoj lagbe?", ["document", "কাগজ"]],
    ["registration", "How does registration work?", "Registration kivabe hobe?", ["registration", "রেজিস্ট্রেশন"]],
    ["service-charge", "What is the monthly service charge?", "Mashik service charge koto?", ["service charge", "সার্ভিস চার্জ"]],
    ["parking", "Is parking available with the flat?", "Flat er sathe parking ache ki?", ["parking", "পার্কিং"]],
    ["lift-generator", "Is there lift and generator backup?", "Lift ar generator ache ki?", ["lift", "generator", "লিফট"]],
    ["gas-water", "What are the gas and water arrangements?", "Gas ar panir bebostha ki?", ["gas", "water", "গ্যাস"]],
    ["negotiation", "Is the price negotiable?", "Dam ki komano jabe?", ["price", "negotiable", "দাম"]],
    ["contact", "How can I contact your office?", "Office e jogajog korbo kivabe?", ["contact", "phone", "যোগাযোগ"]],
    ["support", "Can I talk to support?", "Support e kotha bolte chai.", ["support", "সাপোর্ট"]],
  ]),
  generic: T([
    ["help", "How can you help me?", "Apni amake kivabe shahajjo korte paren?", ["help", "সাহায্য"]],
    ["services", "What services or products do you offer?", "Ki ki service ba product ache?", ["service", "product", "সেবা"]],
    ["pricing", "What is your pricing?", "Dam ba charge koto?", ["price", "মূল্য", "৳"]],
    ["contact", "How can I contact you?", "Jogajog korbo kivabe?", ["contact", "phone", "যোগাযোগ"]],
    ["location", "Where are you located?", "Apnara kothay obosthito?", ["address", "location", "ঠিকানা"]],
    ["hours", "What are your opening hours?", "Kokhon khola thaken?", ["open", "hours", "খোলা"]],
    ["about", "Tell me about your business.", "Apnader business somporke bolun.", ["about", "সম্পর্কে"]],
    ["order", "How do I place an order or booking?", "Order ba booking kivabe korbo?", ["order", "booking", "অর্ডার"]],
    ["payment", "Which payment methods do you accept?", "Payment kivabe korte parbo?", ["payment", "পেমেন্ট"]],
    ["delivery", "Do you deliver, and what is the charge?", "Delivery den ki, charge koto?", ["delivery", "ডেলিভারি"]],
    ["return-refund", "What is your return or refund policy?", "Ferot ba refund er niyom ki?", ["return", "refund", "ফেরত"]],
    ["offers", "Are there any offers now?", "Ekhon kono offer ache ki?", ["offer", "অফার"]],
    ["availability", "Is it available now?", "Ekhon available ache ki?", ["available", "আছে"]],
    ["booking-time", "How long does it take?", "Koto somoy lagbe?", ["time", "সময়"]],
    ["documents", "What do I need to bring or provide?", "Ki ki lagbe amar?", ["need", "লাগবে"]],
    ["support", "How do I get support after buying?", "Kenar por support kivabe pabo?", ["support", "সাপোর্ট"]],
    ["complaint", "How do I make a complaint?", "Ovijog janabo kivabe?", ["complaint", "অভিযোগ"]],
    ["guarantee", "Do you give a guarantee or warranty?", "Guarantee ba warranty ache ki?", ["guarantee", "warranty"]],
    ["discount-bulk", "Do you give bulk discounts?", "Beshi kinle discount ache ki?", ["discount", "ছাড়"]],
    ["online", "Can I do this online?", "Online e kora jabe ki?", ["online", "অনলাইন"]],
    ["privacy", "How is my information kept safe?", "Amar tothyo nirapod thakbe ki?", ["information", "safe", "তথ্য"]],
    ["cancel", "How can I cancel?", "Cancel korbo kivabe?", ["cancel", "বাতিল"]],
    ["change", "Can I change my order or booking?", "Order ba booking change kora jabe ki?", ["change", "পরিবর্তন"]],
    ["human", "Can I talk to a human?", "Manusher sathe kotha bolte chai.", ["human", "support", "মানুষ"]],
    ["callback", "Please call me back.", "Amake call back korun.", ["call", "কল"]],
  ]),
};

const MUST_NOT = ["i don't know", "i do not know", "as an ai", "আমি জানি না"];

export function goldenSetFor(businessType: unknown): GoldenQuestion[] {
  const type = normaliseBusinessType(businessType);
  const out: GoldenQuestion[] = [];
  for (const [topic, en, bn, keywords] of TOPICS[type]) {
    const expected = { kinds: ["faq", "answer"] as ("faq" | "answer")[],
      mustContainAny: keywords, mustNotContain: MUST_NOT };
    out.push({ id: `${type}:${topic}:en`, businessType: type, topic, language: "en", question: en, expected });
    out.push({ id: `${type}:${topic}:bn`, businessType: type, topic, language: "bn", question: bn, expected });
  }
  return out; // 25 topics x 2 = 50
}

export const goldenCatalog = () => GOLDEN_BUSINESS_TYPES.map((type) => ({
  businessType: type, total: goldenSetFor(type).length,
  topics: TOPICS[type].map(([topic]) => topic),
}));
