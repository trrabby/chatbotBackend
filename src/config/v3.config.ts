// V3 feature flags. Everything is config-driven, like the rest of the service:
// return creation against the shop is OFF by default (requests are recorded
// locally for support follow-up), and stock-alert sending is OFF by default
// (a pluggable notifier stub logs instead of sending).
export const v3Config = {
  returnCreateEnabled: String(process.env.RETURN_CREATE_ENABLED || "false") === "true",
  stockAlertNotifyEnabled: String(process.env.STOCK_ALERT_NOTIFY_ENABLED || "false") === "true",
  stockAlertNotifyChannel: (process.env.STOCK_ALERT_NOTIFY_CHANNEL || "log").toLowerCase(), // log | sms | email (stub)
};
