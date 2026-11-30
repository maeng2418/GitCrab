import { describe, expect, it } from "vitest";
import { authorColor, initials, isMine } from "./authors";

describe("initials", () => {
  it("uses first letters of latin words", () => {
    expect(initials("Jane Doe")).toBe("JD");
    expect(initials("octocat")).toBe("O");
  });
  it("uses the first syllable for hangul names", () => {
    expect(initials("김명성 STAY FE개발")).toBe("김");
  });
  it("handles empty names", () => {
    expect(initials("  ")).toBe("?");
  });
});

describe("isMine", () => {
  const me = { name: "Jane", email: "Jane@Example.com" };
  it("matches email case-insensitively", () => {
    expect(isMine(me, "jane@example.com", "Someone")).toBe(true);
    expect(isMine(me, "bob@example.com", "Jane")).toBe(false);
  });
  it("falls back to the name without an email", () => {
    expect(isMine({ name: "Jane", email: "" }, "", "Jane")).toBe(true);
    expect(isMine(null, "jane@example.com", "Jane")).toBe(false);
  });
});

it("gives an author the same colour every time", () => {
  expect(authorColor("A@x.com", "a")).toBe(authorColor("a@x.com", "b"));
});
