// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import { ErrorBoundary } from "./ErrorBoundary";

let broken = true;
function Child() {
  if (broken) throw new Error("boom");
  return <p>child works</p>;
}

beforeEach(() => {
  setLanguage("en");
  broken = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const boundary = (props: { onAction?: () => void; resetKey?: unknown } = {}) => (
  <>
    <ErrorBoundary title="common.crash.title.tab" action="common.crash.action.reloadTab" {...props}>
      <Child />
    </ErrorBoundary>
    <p>sibling</p>
  </>
);

describe("ErrorBoundary", () => {
  it("shows the error in place of the child and leaves siblings mounted", () => {
    render(boundary());
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    expect(screen.getByText("sibling")).toBeInTheDocument();
  });

  it("mounts the child again from the button", () => {
    render(boundary());
    broken = false;
    fireEvent.click(screen.getByText("Reload tab"));
    expect(screen.getByText("child works")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the fallback again when the child still throws", () => {
    render(boundary());
    fireEvent.click(screen.getByText("Reload tab"));
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
  });

  it("clears the error when resetKey changes, not on other renders", () => {
    const { rerender } = render(boundary({ resetKey: "pulls/1" }));
    broken = false;
    rerender(boundary({ resetKey: "pulls/1" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    rerender(boundary({ resetKey: "pulls/2" }));
    expect(screen.getByText("child works")).toBeInTheDocument();
  });

  it("words the fallback in the language set when it shows", () => {
    const element = boundary();
    setLanguage("ko");
    render(element);
    expect(screen.getByText("탭 다시 불러오기")).toBeInTheDocument(); // i18n-ignore
  });

  it("runs onAction instead of remounting when given", () => {
    const onAction = vi.fn();
    render(boundary({ onAction }));
    fireEvent.click(screen.getByText("Reload tab"));
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("copies the message and the component stack", () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(boundary());
    fireEvent.click(screen.getByText("Copy details"));
    expect(writeText.mock.calls[0][0]).toContain("boom");
    expect(writeText.mock.calls[0][0]).toContain("Child");
  });
});
