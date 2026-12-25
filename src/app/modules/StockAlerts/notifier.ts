import { v3Config } from "../../../config/v3.config";
/**
 * Stock-alert notifier — Phase 0 truth fix (26 Dec 2026).
 *
 * There is NO real SMS/email/WhatsApp/Messenger sender wired here yet
 * (real send is Phase 5). This function therefore NEVER reports
 * sent:true: a subscription must stay pending (readyToNotify) with an
 * honest status instead of being falsely marked notified. When a real
 * provider is wired, return sent:true only after the provider accepts
 * the message.
 */
export interface NotifyResult {
  sent: boolean;
  channel: string;
  /** pending-disabled = STOCK_ALERT_NOTIFY_ENABLED is off;
   *  pending-no-provider = enabled, but no real sender is bundled yet. */
  status: "pending-disabled" | "pending-no-provider" | "sent";
  reason: string;
}
export async function notifyStockAlert(input: { contact: string; productName?: string; productRef: string }): Promise<NotifyResult> {
  const channel = v3Config.stockAlertNotifyChannel;
  if (!v3Config.stockAlertNotifyEnabled) {
    console.log(`[stock-alert:pending] would notify ${input.contact} about "${input.productName || input.productRef}" via ${channel} (sending disabled; left pending, NOT marked notified)`);
    return { sent: false, channel, status: "pending-disabled",
      reason: "Stock-alert sending is disabled (STOCK_ALERT_NOTIFY_ENABLED=false); subscription left pending." };
  }
  console.log(`[stock-alert:pending] notify ${input.contact} about "${input.productName || input.productRef}" via ${channel} (no real provider wired yet; left pending, NOT marked notified)`);
  return { sent: false, channel, status: "pending-no-provider",
    reason: "Stock-alert sending is enabled but no real SMS/email provider is wired yet; subscription left pending." };
}
