// V3 feature flags. Everything is config-driven, like the rest of the service:
// return creation against the shop is OFF by default (requests are recorded
// locally for support follow-up). Stock-alert sending (Phase 5 real
// email/WhatsApp/Messenger) is ON unless STOCK_ALERT_NOTIFY_ENABLED=false;
// the notifier reads env per call, these are the boot-time mirrors.
export const v3Config = {
  returnCreateEnabled: String(process.env.RETURN_CREATE_ENABLED || "false") === "true",
  stockAlertNotifyEnabled: String(process.env.STOCK_ALERT_NOTIFY_ENABLED ?? "true").toLowerCase() !== "false",
  stockAlertNotifyChannel: (process.env.STOCK_ALERT_NOTIFY_CHANNEL || "auto").toLowerCase(), // auto | email | whatsapp | messenger
};
