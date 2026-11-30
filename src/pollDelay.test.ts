import { expect, test } from "vitest";
import { pollDelay } from "./pollDelay";

test("focused windows poll every 4s, background windows every 15s", () => {
  expect(pollDelay({ focused: true, hidden: false, lastMs: 50 })).toBe(4000);
  expect(pollDelay({ focused: false, hidden: false, lastMs: 50 })).toBe(15000);
});

test("hidden windows stop polling", () => {
  expect(pollDelay({ focused: false, hidden: true, lastMs: 50 })).toBeNull();
  expect(pollDelay({ focused: true, hidden: true, lastMs: 50 })).toBeNull();
});

test("slow repositories back off to keep git under 10% duty", () => {
  expect(pollDelay({ focused: true, hidden: false, lastMs: 700 })).toBe(7000);
  expect(pollDelay({ focused: false, hidden: false, lastMs: 2000 })).toBe(20000);
});
