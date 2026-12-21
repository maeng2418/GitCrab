// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import { CommitPanel } from "./CommitPanel";

vi.mock("../prefs", () => {
  const layout = { left: 240, side: 320, messageBox: 120 };
  const prefs = { layout, viewAllFiles: false, columns: {}, dimOthers: true, graphAvatars: true, graphLazyLoad: true, relativeDates: true };
  return { DEFAULT_PREFS: prefs, usePrefs: () => ({ prefs, update: () => {} }) };
});

function setup(detailError: string | null) {
  const onRetryDetail = vi.fn();
  render(
    <CommitPanel
      repo="/tmp/repo"
      detail={null}
      detailError={detailError}
      onRetryDetail={onRetryDetail}
      activePath={null}
      onOpenFile={vi.fn()}
      onSelectCommit={vi.fn()}
      wipCount={0}
      onViewChanges={vi.fn()}
      busy={false}
      head={null}
      onReword={vi.fn()}
    />,
  );
  return { onRetryDetail };
}

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
});

describe("CommitPanel without a detail", () => {
  it("shows the loading text while the load is on its way", () => {
    setup(null);
    expect(screen.getByText("Loading…")).toBeTruthy();
  });

  it("shows the error with a retry button, not the loading text", () => {
    const { onRetryDetail } = setup("Could not read the commit");
    expect(screen.getByText("Could not read the commit")).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetryDetail).toHaveBeenCalledTimes(1);
  });
});
