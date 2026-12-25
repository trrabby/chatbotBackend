/** Keep EQUAL to WIDGET_VERSION in widget/ChatWidget.tsx (tests/v54-developer.mjs asserts it). */
export const CURRENT_WIDGET_VERSION = "6.2.0";
/** -1 / 0 / 1 like a semver compare for plain x.y.z strings; unknown parts count as 0. */
export const compareVersions = (a: string, b: string): number => {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0), pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
};
