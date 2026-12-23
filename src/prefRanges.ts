/** Usable ranges for the numeric preferences, shared by the load-time schema (schemas.ts) and
 * the Preferences inputs, so a stored value and a typed value obey the same bounds.
 * Zoom's bounds are the smallest and largest stepZoom level (ZOOM_LEVELS in prefs.tsx);
 * the layout bounds cover every panel and column width the resizers allow. */
export const PREF_RANGES = {
  autoFetchMinutes: { min: 0, max: 60 },
  graphCommitLimit: { min: 100, max: 50000 },
  diffFontSize: { min: 9, max: 24 },
  tabSize: { min: 1, max: 8 },
  zoom: { min: 0.67, max: 2 },
  layout: { min: 20, max: 2000 },
} as const;
