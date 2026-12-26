/**
 * Owner update 17 Dec 2026 — classified errors.
 * Every new/changed error carries a stable `code`, an English `message`
 * and a Bangla `messageBn` so the frontend can show the user's language
 * without parsing prose. Shape: { success:false, code, message, messageBn }.
 */
export const BN_MESSAGES: Record<string, string> = {
  MUST_CHANGE_PASSWORD: "প্রথমে আপনার পাসওয়ার্ড পরিবর্তন করুন, তারপর পোর্টাল ব্যবহার করা যাবে।",
  PORTAL_USER_EXISTS: "এই ইমেইল/ইউজারনেম দিয়ে ইতিমধ্যে একজন পোর্টাল ব্যবহারকারী আছেন।",
  PORTAL_USER_NOT_FOUND: "এই ক্লায়েন্টের জন্য পোর্টাল ব্যবহারকারী পাওয়া যায়নি।",
  PORTAL_IDENTITY_REQUIRED: "ইমেইল অথবা ইউজারনেম দিন।",
  PORTAL_USERNAME_INVALID: "ইউজারনেম ৩–৪০ অক্ষরের হতে হবে (ছোট হাতের অক্ষর, সংখ্যা, . _ -)।",
  PORTAL_EMAIL_INVALID: "সঠিক ইমেইল ঠিকানা দিন।",
  PASSWORD_TOO_SHORT: "পাসওয়ার্ড আরও লম্বা হতে হবে।",
  PASSWORD_REQUIRED: "ডিফল্ট পাসওয়ার্ড দিন (মালিক নিজে ঠিক করে দেবেন)।",
  CURRENT_PASSWORD_WRONG: "বর্তমান পাসওয়ার্ড মেলেনি।",
  PASSWORD_UNCHANGED: "নতুন পাসওয়ার্ড আগেরটির থেকে আলাদা হতে হবে।",
  INVALID_CREDENTIALS: "ইমেইল/ইউজারনেম অথবা পাসওয়ার্ড ভুল।",
  CLIENT_NOT_FOUND: "ক্লায়েন্ট পাওয়া যায়নি।",
  CONNECTOR_ROUTES_INVALID: "কানেক্টর রুটের তথ্য ঠিক নেই — যাচাই করে আবার দিন।",
  CONNECTOR_PRESET_UNKNOWN: "এই প্রিসেটটি জানা নেই।",
  CONNECTOR_PRESET_CONFIRM_REQUIRED: "এই ক্লায়েন্টের সংরক্ষিত রুট আছে — প্রিসেট বসালে সেগুলো বদলে যাবে। নিশ্চিত করে আবার পাঠান।",
  CONNECTOR_ROUTES_LOAD_FAILED: "সংরক্ষিত রুট আছে কিন্তু লোড করা যাচ্ছে না — সেভ করলে সেগুলো বদলে যাবে। আবার লোড করুন, অথবা নিশ্চিত করে ওভাররাইট করুন।",
  ROUTE_NOT_DEFINED: "এই রুটটি এখনো সংজ্ঞায়িত করা হয়নি।",
  ROUTE_TEST_FAILED: "রুট টেস্ট ব্যর্থ হয়েছে — ব্যাকএন্ড ঠিকানা ও রুট যাচাই করুন।",
  ROUTE_TEST_TIMEOUT: "রুট টেস্টে সময় শেষ হয়ে গেছে — সার্ভার সাড়া দিচ্ছে না।",
  ROUTE_SSRF_BLOCKED: "নিরাপত্তার কারণে এই ঠিকানায় অনুরোধ পাঠানো যাবে না।",
  MEMORY_ROUTES_NOT_DEFINED: "ওয়েবসাইট মেমরি চালাতে আগে কানেক্টর রুট সংজ্ঞায়িত করুন অথবা ওয়েবসাইটের URL দিন।",
  MEMORY_KNOWLEDGE_ONLY: "এই ক্লায়েন্ট knowledge-only মোডে আছে — ম্যানুয়াল মেমরি যোগ করুন অথবা রুট সংজ্ঞায়িত করুন।",
  MEMORY_ENTRY_NOT_FOUND: "মেমরি এন্ট্রি পাওয়া যায়নি।",
  SETTINGS_SITE_MASTER: "সাইটে লগইন করা নেই — এখানে শুধু দেখা যাবে; সাইটের Settings → Chatbot-ই মাস্টার।",
  SETTINGS_KEY_UNKNOWN: "এই সেটিং কীটি জানা নেই।",
  SETTINGS_SECRET_PORTAL_FORBIDDEN: "গোপন সেটিং পোর্টাল থেকে বদলানো যাবে না।",
  SETTINGS_PLATFORM_OWNER_ONLY: "প্ল্যাটফর্ম সেটিং শুধু মালিক বদলাতে পারবেন।",
  SETTINGS_VALUE_INVALID: "একটি সেটিংয়ের মান ঠিক নেই — যাচাই করে আবার দিন।",
  SETTINGS_SECTION_UNKNOWN: "এই সেটিং বিভাগটি জানা নেই।",
  EMAIL_SENT: "ইমেইল পাঠানো হয়েছে।",
  SMTP_VERIFIED: "SMTP সংযোগ ও লগইন যাচাই হয়েছে।",
  SMTP_NOT_CONFIGURED: "SMTP এখনো পুরোপুরি সেট করা হয়নি — Settings → Email / SMTP থেকে সেট করুন।",
  SMTP_DISABLED: "ইমেইল পাঠানো বন্ধ আছে (smtp_enabled)।",
  SMTP_AUTH_FAILED: "SMTP লগইন গ্রহণ হয়নি — ইউজারনেম ও পাসওয়ার্ড যাচাই করুন (Gmail হলে অ্যাপ পাসওয়ার্ড ব্যবহার করুন)।",
  SMTP_HOST_NOT_FOUND: "SMTP হোস্ট খুঁজে পাওয়া যায়নি — হোস্টের নাম যাচাই করুন।",
  SMTP_PORT_CLOSED: "সংযোগ প্রত্যাখ্যান হয়েছে — পোর্ট বন্ধ বা ব্লক করা আছে; পোর্ট (465/587) যাচাই করুন।",
  SMTP_TLS_FAILED: "TLS/SSL ব্যর্থ — secure টগল ও পোর্ট মিলিয়ে দেখুন: 465-এ secure ON, 587-তে secure OFF (STARTTLS)।",
  SMTP_TIMEOUT: "SMTP সার্ভার সময়মতো সাড়া দেয়নি — হোস্ট/পোর্ট ও ফায়ারওয়াল যাচাই করুন।",
  SMTP_RECIPIENT_REJECTED: "সার্ভার প্রেরক বা প্রাপকের ঠিকানা প্রত্যাখ্যান করেছে — From ইমেইল ও প্রাপক যাচাই করুন।",
  SMTP_CONNECTION_DROPPED: "SMTP সংযোগ মাঝপথে ছিন্ন হয়েছে — secure/পোর্ট মিল যাচাই করুন।",
  SMTP_SEND_FAILED: "SMTP সার্ভারে পাঠানো ব্যর্থ হয়েছে — হোস্ট, পোর্ট, secure, ইউজারনেম ও পাসওয়ার্ড আবার যাচাই করুন।",
  EMAIL_RECIPIENT_INVALID: "সঠিক প্রাপকের ইমেইল ঠিকানা দিন।",
  EMAIL_RECIPIENT_NOT_SET: "এই নোটিফিকেশনের জন্য কোনো প্রাপক ইমেইল সেট করা নেই (Settings → Notifications)।",
  EMAIL_TOGGLE_OFF: "এই ধরনের ইমেইল Settings → Notifications থেকে বন্ধ করা আছে।",
  AI_NOT_CONFIGURED: "AI API কী সেট করা নেই — আগে AI সেটিংয়ে কী দিন।",
  AI_AUTH_FAILED: "AI প্রোভাইডার কীটি প্রত্যাখ্যান করেছে — কী যাচাই করুন।",
  AI_MODEL_NOT_FOUND: "AI মডেলটি পাওয়া যায়নি — মডেলের নাম যাচাই করুন।",
  AI_RATE_LIMITED: "AI প্রোভাইডারের কোটা/রেট লিমিট শেষ — কিছুক্ষণ পরে চেষ্টা করুন।",
  AI_TIMEOUT: "AI প্রোভাইডার সময়মতো সাড়া দেয়নি।",
  AI_UNREACHABLE: "AI প্রোভাইডারের কাছে পৌঁছানো যায়নি — বেস URL ও নেটওয়ার্ক যাচাই করুন।",
  AI_TEST_FAILED: "AI টেস্ট ব্যর্থ হয়েছে — প্রোভাইডার, মডেল ও কী যাচাই করুন।",
  CHANNEL_NOT_CONNECTED: "এই চ্যানেলটি এখনো কানেক্ট করা হয়নি।",
  CHANNEL_TOKEN_INVALID: "চ্যানেল টোকেনটি অকার্যকর বা মেয়াদ শেষ — আবার কানেক্ট করুন।",
  CHANNEL_TEST_FAILED: "চ্যানেল টেস্ট ব্যর্থ হয়েছে।",
  CHANNEL_UNKNOWN: "চ্যানেলটি facebook অথবা whatsapp হতে হবে।",
  WEBHOOK_URL_INVALID: "সঠিক http/https ওয়েবহুক URL দিন।",
  WEBHOOK_SSRF_BLOCKED: "নিরাপত্তার কারণে এই ঠিকানায় ওয়েবহুক পাঠানো যাবে না।",
  WEBHOOK_TIMEOUT: "ওয়েবহুক সার্ভার সময়মতো সাড়া দেয়নি।",
  WEBHOOK_UNREACHABLE: "ওয়েবহুক সার্ভারের কাছে পৌঁছানো যায়নি।",
  WEBHOOK_HTTP_ERROR: "ওয়েবহুক সার্ভার ত্রুটি ফিরিয়েছে।",
  AI_TEST_OK: "AI সংযোগ কাজ করছে।",
  CHANNEL_TEST_OK: "চ্যানেল সংযোগ যাচাই হয়েছে।",
  WEBHOOK_TEST_OK: "ওয়েবহুক পৌঁছেছে।",
  PRESET_LINES_INVALID: "প্রিসেট লাইনগুলো ঠিক নেই — প্রতিটি লাইনের লেবেল, আইকন ও অ্যাকশন যাচাই করে আবার দিন।",
  PRESET_LINES_TOO_MANY: "প্রতি ক্লায়েন্টে সর্বোচ্চ ১২টি প্রিসেট লাইন রাখা যাবে — কিছু বন্ধ বা মুছে আবার চেষ্টা করুন।",
  PRESET_LINE_DUPLICATE_ID: "দুটি প্রিসেট লাইনের আইডি একই — প্রতিটির আইডি আলাদা হতে হবে।",
  PRESET_LINE_URL_INVALID: "লিংকটি ঠিক নেই — https://, http://, tel:, mailto:, / দিয়ে শুরু হওয়া পথ অথবা {websiteUrl} প্লেসহোল্ডার দিন।",
  CLIENT_URL_INVALID: "ক্লায়েন্ট URL ঠিক নেই — স্কিম (https/http) ও ঠিকানা যাচাই করে আবার দিন।",
  PRESET_LINE_NOT_FOUND: "এই প্রিসেট লাইনটি পাওয়া যায়নি।",
  OFFLINE_QUEUED_NOT_ALLOWED: "এই কাজটি অফলাইনে জমা রেখে পরে পাঠানো যাবে না — ইন্টারনেট থাকা অবস্থায় আবার করুন।",
  OFFLINE_SYNC_INVALID: "অফলাইন সিঙ্কের তথ্য ঠিক নেই — যাচাই করে আবার পাঠান।",
  IDEMPOTENCY_KEY_REQUIRED: "প্রতিটি অফলাইন কাজের জন্য একটি অনন্য idempotency key লাগবে।",
  IDEMPOTENCY_KEY_REUSED: "এই idempotency key দিয়ে আগেই অন্য তথ্য পাঠানো হয়েছে — নতুন key ব্যবহার করুন।",
  IDEMPOTENCY_IN_PROGRESS: "এই কাজটি এখনো প্রসেস হচ্ছে — একটু পরে আবার চেষ্টা করুন।",
  VERSION_CONFLICT: "সার্ভারে এর নতুন সংস্করণ আছে — আগে সেটি দেখে তারপর আবার সংরক্ষণ করুন।",
  INBOX_TAB_INVALID: "ইনবক্স ট্যাবটি leads, conversations অথবা unanswered হতে হবে।",
  LEAD_NOT_FOUND: "এই ক্লায়েন্টের জন্য লিড পাওয়া যায়নি।",
  LEAD_STATUS_INVALID: "লিডের অবস্থা NEW, CONTACTED, CONVERTED অথবা CLOSED হতে হবে।",
  LEAD_UPDATE_INVALID: "লিড আপডেটের তথ্য ঠিক নেই — যাচাই করে আবার দিন।",
  CONVERSATION_NOT_FOUND: "এই ক্লায়েন্টের জন্য কথোপকথন পাওয়া যায়নি।",
  UNANSWERED_NOT_FOUND: "উত্তরহীন প্রশ্নটি পাওয়া যায়নি।",
  UNANSWERED_ANSWER_REQUIRED: "আগে উত্তরটি লিখুন (অন্তত ২ অক্ষর) — সংরক্ষণ করলেই বট এটি শিখে নেবে, তাই খালি রাখা যাবে না।",
  FAQ_ANSWER_REQUIRED: "FAQ-এর উত্তর দিন, তারপর অনুমোদনের জন্য পাঠান।",
  CHANNEL_FEATURE_NOT_GRANTED: "এই চ্যানেলের লাইসেন্স ফিচার এই ক্লায়েন্টকে দেওয়া হয়নি।",
  CHANNEL_CONNECT_INVALID: "চ্যানেল কানেক্টের তথ্য ঠিক নেই — আইডি ও টোকেন যাচাই করুন।",
  CHANNEL_ALREADY_CONNECTED: "এই পেজ/নম্বরটি অন্য ক্লায়েন্টের সঙ্গে কানেক্ট করা আছে।",
  CHANNEL_ENCRYPTION_NOT_CONFIGURED: "সার্ভারে টোকেন এনক্রিপশন সেট করা নেই — CHANNEL_ENCRYPTION_KEY অথবা SETTINGS_ENCRYPTION_KEY সেট করুন।",
  CHANNEL_GRAPH_UNREACHABLE: "Meta Graph-এর কাছে পৌঁছানো যায়নি — কিছুক্ষণ পরে আবার টেস্ট করুন।",
  CHANNEL_GRAPH_ERROR: "Meta Graph ত্রুটি ফিরিয়েছে — টোকেন ও অনুমতি যাচাই করুন।",
  DOCUMENT_REQUIRED: "একটি ফাইল সংযুক্ত করুন (.txt, .md, .csv, .json, .pdf অথবা .docx)।",
  DOCUMENT_TYPE_UNSUPPORTED: "এই ফাইলের ধরন সমর্থিত নয় — .txt, .md, .csv, .json, .pdf অথবা .docx আপলোড করুন।",
  DOCUMENT_TOO_LARGE: "ফাইলটি বেশি বড় (সর্বোচ্চ ৫ MB)।",
  DOCUMENT_NO_TEXT: "এই ফাইল থেকে কোনো লেখা বের করা যায়নি।",
  DOCUMENT_NOT_FOUND: "এই ক্লায়েন্টের জন্য ডকুমেন্ট পাওয়া যায়নি।",
  MEMORY_SOURCE_NOT_FOUND: "এই ক্লায়েন্টের জন্য ওয়েবসাইট সোর্স পাওয়া যায়নি।",
  MEMORY_SOURCE_URL_INVALID: "সঠিক ওয়েবসাইট URL দিন (https:// দিয়ে শুরু)।",
  VALIDATION_ERROR: "তথ্য যাচাই করে আবার চেষ্টা করুন।",
  FORBIDDEN: "এই কাজের অনুমতি আপনার নেই।",
  NOT_FOUND: "পাওয়া যায়নি।",
  UNAUTHORIZED: "আবার সাইন ইন করুন।",
};
export const messageBnFor = (code: string, fallback?: string): string =>
  BN_MESSAGES[code] || fallback || "কিছু একটা ভুল হয়েছে — আবার চেষ্টা করুন।";

export class ClassifiedError extends Error {
  public messageBn: string;
  constructor(public status: number, message: string, public code: string = "VALIDATION_ERROR", messageBn?: string) {
    super(message);
    this.messageBn = messageBn || messageBnFor(code);
  }
}
export const errorBody = (e: any, fallbackStatus = 500) => {
  const status = typeof e?.status === "number" ? e.status : typeof e?.statusCode === "number" ? e.statusCode : fallbackStatus;
  const code = typeof e?.code === "string" && e.code ? e.code : status >= 500 ? "INTERNAL_ERROR" : "VALIDATION_ERROR";
  return {
    status,
    body: {
      success: false,
      code,
      message: status >= 500 && !(e instanceof ClassifiedError)
        ? "Something went wrong on the server. Please try again; the error has been logged."
        : String(e?.message || "Request failed."),
      messageBn: typeof e?.messageBn === "string" && e.messageBn ? e.messageBn : messageBnFor(code),
    },
  };
};
