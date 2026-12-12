// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { isDialogOpen, isOverlayOpen } from "./overlayGuard";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("overlayGuard", () => {
  it("reports no overlay on a plain window", () => {
    document.body.innerHTML = "<main><input /></main>";
    expect(isOverlayOpen()).toBe(false);
    expect(isDialogOpen()).toBe(false);
  });

  it.each([
    ["a dialog backdrop", '<div class="dialog-backdrop"><form class="dialog"></form></div>'],
    ["a context menu backdrop", '<div class="ctx-backdrop"></div>'],
    ["a menu without a backdrop", '<ul role="menu"><li>Copy</li></ul>'],
    ["an aria-modal dialog", '<div role="dialog" aria-modal="true"></div>'],
  ])("blocks shortcuts for %s", (_label, html) => {
    document.body.innerHTML = html;
    expect(isOverlayOpen()).toBe(true);
    expect(isDialogOpen()).toBe(true);
  });

  it("counts Preferences as an overlay but leaves its own close shortcuts alone", () => {
    document.body.innerHTML = '<div class="prefs" role="dialog" aria-modal="true"></div>';
    expect(isOverlayOpen()).toBe(true);
    expect(isDialogOpen()).toBe(false);
  });

  it("still blocks when a dialog is open over Preferences", () => {
    document.body.innerHTML = '<div class="prefs" role="dialog" aria-modal="true"></div><div class="dialog-backdrop"></div>';
    expect(isOverlayOpen()).toBe(true);
    expect(isDialogOpen()).toBe(true);
  });
});
