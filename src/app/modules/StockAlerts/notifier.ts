import { v3Config } from "../../../config/v3.config";
/**
 * Pluggable stock-alert notifier. Actual SMS/email sending is behind config
 * flags (STOCK_ALERT_NOTIFY_ENABLED, default off); the default implementation
 * is a stub that logs what WOULD be sent, so the check endpoint can be run
 * safely in any environment. Wire a real SMS/email provider here later.
 */
export interface NotifyResult { sent: boolean; channel: string }
export async function notifyStockAlert(input: { contact: string; productName?: string; productRef: string }): Promise<NotifyResult> {
  const channel = v3Config.stockAlertNotifyChannel;
  if (!v3Config.stockAlertNotifyEnabled) {
    console.log(`[stock-alert:notifier-stub] would notify ${input.contact} about "${input.productName || input.productRef}" via ${channel} (sending disabled)`);
    return { sent: false, channel };
  }
  // Sending is enabled but no real provider is bundled in V3 — still a stub.
  console.log(`[stock-alert:notifier-stub] notify ${input.contact} about "${input.productName || input.productRef}" via ${channel}`);
  return { sent: true, channel };
}
