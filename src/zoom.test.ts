import { expect, it } from "vitest";
import { stepZoom } from "./prefs";

it("steps through zoom levels and clamps at the ends", () => {
  expect(stepZoom(1, 1)).toBe(1.1);
  expect(stepZoom(1, -1)).toBe(0.9);
  expect(stepZoom(2, 1)).toBe(2);
  expect(stepZoom(0.67, -1)).toBe(0.67);
  expect(stepZoom(1.2, 1)).toBe(1.25);
});
