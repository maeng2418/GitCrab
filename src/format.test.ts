import { expect, test } from "vitest";
import { fullDate } from "./format";

test("fullDate keeps the ko-KR toLocaleString output", () => {
  for (const t of [0, 1_700_000_000, 1_796_000_000]) expect(fullDate(t)).toBe(new Date(t * 1000).toLocaleString("ko-KR"));
});
