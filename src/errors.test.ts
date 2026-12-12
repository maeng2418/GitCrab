import { describe, expect, it } from "vitest";
import { errorText } from "./errors";

describe("errorText", () => {
  it("passes plain strings through", () => {
    expect(errorText("boom")).toBe("boom");
    expect(errorText("")).toBe("");
  });

  it("uses an Error's message", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
  });

  it("strips a leading 'Error: ' prefix from strings and Errors", () => {
    expect(errorText("Error: boom")).toBe("boom");
    expect(errorText(new Error("Error: boom"))).toBe("boom");
  });

  it("strips the prefix only once", () => {
    expect(errorText("Error: Error: boom")).toBe("Error: boom");
  });

  it("does not strip a non-leading prefix", () => {
    expect(errorText("fatal Error: boom")).toBe("fatal Error: boom");
  });

  it("stringifies non-Error values", () => {
    expect(errorText(42)).toBe("42");
    expect(errorText(null)).toBe("null");
    expect(errorText(undefined)).toBe("undefined");
    expect(errorText({ code: 1 })).toBe("[object Object]");
  });
});
