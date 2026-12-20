// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import { GraphView } from "./GraphView";

vi.mock("../prefs", () => {
  const layout = { left: 240, side: 320, messageBox: 120 };
  const prefs = {
    layout,
    columns: { refs: 120, graph: 60, author: 100, date: 90, sha: 80 },
    dimOthers: true,
    graphAvatars: true,
    graphLazyLoad: true,
    relativeDates: true,
    viewAllFiles: false,
  };
  return { DEFAULT_PREFS: prefs, usePrefs: () => ({ prefs, update: () => {} }) };
});

function setup(loading: boolean) {
  render(
    <GraphView
      rows={[]}
      loading={loading}
      columns={1}
      head={null}
      status={null}
      selected={null}
      onSelect={vi.fn()}
      onRowContextMenu={vi.fn()}
      onRefDoubleClick={vi.fn()}
      truncated={false}
      loadingMore={false}
      onLoadMore={vi.fn()}
      me={null}
      wipSummary=""
      onWipSummary={vi.fn()}
    />,
  );
}

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
});

describe("GraphView with no rows", () => {
  it("says loading, not empty, before the first load finishes", () => {
    setup(true);
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByText("No commits yet. Create a file and make your first commit.")).toBeNull();
  });

  it("says empty once the load finished with no commits", () => {
    setup(false);
    expect(screen.getByText("No commits yet. Create a file and make your first commit.")).toBeTruthy();
  });
});
