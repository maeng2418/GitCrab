import { expect, test } from "vitest";
import { LruCache } from "./lruCache";

test("evicts the least recently used entry", () => {
  const c = new LruCache<string, number>(2);
  c.set("a", 1);
  c.set("b", 2);
  expect(c.get("a")).toBe(1); // "a" is now the most recent
  c.set("c", 3);
  expect(c.get("b")).toBeUndefined();
  expect(c.get("a")).toBe(1);
  expect(c.get("c")).toBe(3);
  expect(c.size).toBe(2);
});

test("overwriting a key keeps one entry and refreshes it", () => {
  const c = new LruCache<string, number>(2);
  c.set("a", 1);
  c.set("b", 2);
  c.set("a", 9);
  c.set("c", 3);
  expect(c.get("a")).toBe(9);
  expect(c.get("b")).toBeUndefined();
});
