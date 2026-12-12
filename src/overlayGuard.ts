/** Overlays that own the keyboard while they are up. Class names are kept alongside the ARIA selectors so a dialog that has not been migrated yet still blocks shortcuts. */
const OVERLAY = '[aria-modal="true"], [role="menu"], .dialog-backdrop, .ctx-backdrop, .prefs';
const DIALOG = '[aria-modal="true"]:not(.prefs), [role="menu"], .dialog-backdrop, .ctx-backdrop';

/** True while any overlay is up, Preferences included. */
export function isOverlayOpen(): boolean {
  return document.querySelector(OVERLAY) !== null;
}

/** True while a dialog or menu is up. Preferences does not count: Cmd+W and Cmd+, are its own close shortcuts. */
export function isDialogOpen(): boolean {
  return document.querySelector(DIALOG) !== null;
}
