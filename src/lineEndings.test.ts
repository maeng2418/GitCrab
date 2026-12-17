import { describe, expect, it } from "vitest";
import { joinEols, splitEols } from "./lineEndings";

const save = (raw: string, edit: (text: string) => string) => {
  const split = splitEols(raw);
  return joinEols(split, edit(split.text));
};

describe("line endings of an edited file", () => {
  it("keeps a file with one kind of ending as it is", () => {
    expect(save("a\nb\n", (t) => t.replace("b", "B"))).toBe("a\nB\n");
    expect(save("a\r\nb\r\n", (t) => t.replace("b", "B\nc"))).toBe("a\r\nB\r\nc\r\n");
    expect(save("no newline", (t) => t + "\nmore")).toBe("no newline\nmore");
  });

  it("leaves every untouched line of a mixed file alone", () => {
    const raw = "one\ntwo\r\nthree\nfour\n";
    expect(save(raw, (t) => t)).toBe(raw);
    expect(save(raw, (t) => t.replace("three", "THREE"))).toBe("one\ntwo\r\nTHREE\nfour\n");
    expect(save(raw, (t) => t.replace("two", "TWO"))).toBe("one\nTWO\r\nthree\nfour\n");
  });

  it("follows lines that moved when others were removed and added", () => {
    const raw = "A\nB\r\nC\nD\n";
    // Same number of lines as before, yet every line sits one place higher.
    expect(save(raw, (t) => t.replace("A\n", "") + "E\n")).toBe("B\r\nC\nD\nE\n");
    expect(save(raw, (t) => "new\n" + t.replace("D\n", ""))).toBe("new\nA\nB\r\nC\n");
    expect(save(raw, (t) => t.replace("B", "b").replace("C", "c"))).toBe("A\nb\r\nc\nD\n");
  });

  it("keeps a lone carriage return where the edit did not reach", () => {
    expect(save("a\rb\nc\n", (t) => t.replace("c", "C"))).toBe("a\rb\nC\n");
    expect(save("a\rb\r", (t) => t.replace("b", "B\nc"))).toBe("a\rB\rc\r");
  });

  it("keeps an empty line next to a lone carriage return", () => {
    const blank = save("a\rb\nc\n", (t) => t.replace("a\n", "a\n\n"));
    expect(blank).toBe("a\r\rb\nc\n");
    expect(splitEols(blank).text).toBe("a\n\nb\nc\n");
    expect(splitEols(save("a\r\nb\nc\r", (t) => t.replace("b\n", "b\n\n\n"))).text).toBe("a\nb\n\n\nc\n");
  });

  it("gives added lines the file's usual ending and keeps the rest", () => {
    const raw = "one\ntwo\r\nthree\nfour\n";
    expect(save(raw, (t) => t.replace("three", "three\nnew"))).toBe("one\ntwo\r\nthree\nnew\nfour\n");
    expect(save(raw, (t) => t.replace("one\n", ""))).toBe("two\r\nthree\nfour\n");
    expect(save(raw, (t) => t + "tail\n")).toBe("one\ntwo\r\nthree\nfour\ntail\n");
    expect(save("a\r\nb\r\nc\nd\r\n", (t) => t.replace("b", "b\nx"))).toBe("a\r\nb\r\nx\r\nc\nd\r\n");
  });
});
