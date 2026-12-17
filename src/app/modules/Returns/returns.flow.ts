/**
 * V3 return-request flow — pure, testable state machine.
 * Steps: verify -> item -> reason -> confirm -> done.
 * Verification itself (talking to the shop) lives in returns.service.ts;
 * this file only tracks what has been collected and what comes next.
 */
export type ReturnStep = "verify" | "item" | "mode" | "exchange_variant" | "reason" | "confirm" | "done";
export interface ReturnFlowState {
  step: ReturnStep;
  orderNumber?: string;
  phone?: string;
  verified: boolean;
  items: string[]; // item names from the verified order
  item?: string;
  reason?: string;
  confirmed?: boolean;
  /** V4: "return" (refund) or "exchange" (size/variant swap). */
  mode?: "return" | "exchange";
  /** V4 EXCHANGE: variant labels offered for the picked item. */
  replacementOptions?: string[];
  replacementVariant?: string;
}
export function createReturnFlow(): ReturnFlowState {
  return { step: "verify", verified: false, items: [] };
}
export function markVerified(state: ReturnFlowState, orderNumber: string, items: string[], phone?: string): ReturnFlowState {
  return { ...state, step: "item", verified: true, orderNumber, items, phone: phone ?? state.phone };
}
const YES = /^(yes|y|confirm|ok|sure|হ্যাঁ|হুম)/i;
export const EXCHANGE_RE = /exchange|swap|change (the )?(size|colour|color|variant)|বদল|এক্সচেঞ্জ/i;
/** Apply one user message to the collection steps (item / mode / exchange_variant / reason / confirm). */
export function applyReturnInput(state: ReturnFlowState, text: string): ReturnFlowState {
  const t = text.trim();
  if (!t) return state;
  if (state.step === "item") {
    // V4: a mode preset (customer opened with "exchange…") skips the mode question.
    if (state.mode === "exchange") return { ...state, item: t, step: "exchange_variant" };
    return { ...state, item: t, step: "mode" };
  }
  if (state.step === "mode") {
    if (EXCHANGE_RE.test(t)) return { ...state, mode: "exchange", step: "exchange_variant" };
    return { ...state, mode: "return", step: "reason" };
  }
  if (state.step === "exchange_variant") return { ...state, replacementVariant: t, step: "reason" };
  if (state.step === "reason") return { ...state, item: state.item, reason: t, step: "confirm" };
  if (state.step === "confirm") {
    if (YES.test(t)) return { ...state, confirmed: true, step: "done" };
    return { ...state, confirmed: false, step: "item", item: undefined, reason: undefined, mode: undefined, replacementVariant: undefined, replacementOptions: undefined };
  }
  return state;
}
export const RETURN_REASONS = ["Damaged", "Defective / not working", "Wrong item delivered", "Changed my mind", "Other"];
/**
 * V3.1 (§3): map the bot's free-text / quick-reply reasons to the shop's
 * ReturnRequest reason enum. Anything unrecognised maps to OTHER.
 * Pure + testable.
 */
export type ShopReturnReason = "DAMAGED" | "WRONG_ITEM" | "NOT_AS_DESCRIBED" | "CHANGED_MIND" | "OTHER";
export function mapReturnReason(reason?: string): ShopReturnReason {
  const t = String(reason || "").toLowerCase();
  if (/damag/.test(t)) return "DAMAGED";
  if (/wrong/.test(t)) return "WRONG_ITEM";
  if (/defect|not working|doesn'?t work|not as described|faulty|broken/.test(t)) return "NOT_AS_DESCRIBED";
  if (/changed|mind|no longer|don'?t want/.test(t)) return "CHANGED_MIND";
  return "OTHER";
}
