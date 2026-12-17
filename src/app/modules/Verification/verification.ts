/**
 * Shared customer verification for order-related features (order tracking,
 * returns, reorder). SAFETY RULE, unchanged since V2: a customer is verified
 * only with the shop user's JWT forwarded by the widget, OR a phone number
 * together with an order number that the shop verifies. An order number
 * alone NEVER verifies anyone.
 */
import { shopConfig } from "../../../config/shop.config";
import { Lang, txt } from "../Language/language";
export interface VerificationInput { shopJwt?: string; phone?: string; orderNumber?: string }
/**
 * V3.1 (§1a): when a shop has no phone-verify endpoint (the default for the
 * reference shop), a phone attempt must be answered PLAINLY - phone
 * verification isn't available, please log in - never "could not verify,
 * check your number", which sends the customer in circles. Pure + testable.
 */
export const PHONE_VERIFICATION_UNAVAILABLE_EN =
  "Phone verification isn't available on this shop — please log in to the shop instead, and I can then help with your order. If you're not logged in, you can still track a parcel here with its shipment tracking number.";
export const PHONE_VERIFICATION_UNAVAILABLE_BN =
  "এই শপে ফোন দিয়ে যাচাই করা যায় না — দয়া করে শপে লগইন করুন, তাহলে আমি আপনার অর্ডারে সাহায্য করতে পারব। লগইন না থাকলেও পার্সেলের ট্র্যাকিং নম্বর দিয়ে এখানে পার্সেল ট্র্যাক করা যাবে।";
export function phoneVerificationUnavailable(lang: Lang): string {
  return txt(lang, PHONE_VERIFICATION_UNAVAILABLE_EN, PHONE_VERIFICATION_UNAVAILABLE_BN);
}
/** True when the caller tried phone verification but this shop doesn't offer it. */
export function phoneVerificationAttemptedButUnavailable(v: VerificationInput): boolean {
  return !shopConfig.phoneVerificationEnabled && !v.shopJwt && !!(v.phone && v.phone.trim().length > 0);
}
export function isVerified(v: VerificationInput): boolean {
  if (v.shopJwt && v.shopJwt.trim().length > 0) return true;
  return !!(v.phone && v.phone.trim().length >= 6 && v.orderNumber && v.orderNumber.trim().length > 0);
}
export function parsePhone(text: string): string | undefined {
  const m = text.match(/\+?\d[\d\s-]{8,16}\d/);
  if (!m) return undefined;
  const digits = m[0].replace(/[^\d+]/g, "");
  return digits.length >= 10 ? digits : undefined;
}
export function parseVerificationInput(text: string, orderNumber?: string): VerificationInput {
  return { phone: parsePhone(text), orderNumber };
}
