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
