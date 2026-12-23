// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import { ContextMenuProvider } from "./ContextMenu";
import { Toolbar } from "./Toolbar";

function setup(busy: string | null, cancel: "offered" | "requested" | null) {
  const onCancel = vi.fn();
  const noop = () => {};
  render(
    <ContextMenuProvider>
      <Toolbar
        repoName="repo"
        repoPath="/tmp/repo"
        branch="main"
        detached={false}
        busy={busy}
        cancel={cancel}
        onCancel={onCancel}
        showLabels
        defaultPull="merge"
        stashCount={0}
        leftOpen
        onToggleLeft={noop}
        undoLabel={null}
        redoLabel={null}
        onUndo={noop}
        onRedo={noop}
        onPull={noop}
        onPush={noop}
        onBranch={noop}
        onStash={noop}
        onPop={noop}
        onTerminal={noop}
        onEditor={noop}
        onFolder={noop}
        onRefresh={noop}
        onSearch={noop}
      />
    </ContextMenuProvider>,
  );
  return onCancel;
}

beforeEach(() => setLanguage("en"));

describe("Toolbar busy state", () => {
  it("offers Cancel while a remote action runs", () => {
    const onCancel = setup("Pushing", "offered");
    fireEvent.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("disables Cancel once it was asked for", () => {
    setup("Pushing", "requested");
    expect(screen.getByText("Cancel")).toBeDisabled();
  });

  it("offers no Cancel for a local action or when idle", () => {
    setup("Merging", null);
    expect(screen.queryByText("Cancel")).toBeNull();
  });
});
