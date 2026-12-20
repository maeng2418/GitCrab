// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { setLanguage } from "../i18n";
import type { FileChange } from "../types";
import { ConflictView } from "./ConflictView";

vi.mock("../api", () => ({ api: { readWorkingFile: vi.fn(), writeWorkingFile: vi.fn(), restoreConflict: vi.fn() } }));
vi.mock("../prefs", () => ({ usePrefs: () => ({ prefs: { wordWrap: true, diffFontSize: 13, tabSize: 4 } }) }));

const CONFLICT = "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> topic\n";
const FILE: FileChange = { path: "a.txt", origPath: null, status: "U" };

function setup() {
  vi.mocked(api.readWorkingFile).mockResolvedValue(CONFLICT);
  vi.mocked(api.writeWorkingFile).mockRejectedValue(new Error("disk full"));
  const onResolved = vi.fn();
  const onError = vi.fn();
  const props = {
    repo: "/tmp/repo",
    file: FILE,
    epoch: 0,
    busy: false,
    onClose: vi.fn(),
    onResolved,
    onMergeTool: vi.fn(),
    onConfirmRestore: () => Promise.resolve(true),
    onError,
  };
  const view = render(<ConflictView {...props} />);
  return { props, onResolved, onError, ...view };
}

/** Picks "ours" (an immediate save) and waits for the write to fail and report. */
async function pickOursAndFail(onError: ReturnType<typeof vi.fn>) {
  fireEvent.click(await screen.findByRole("button", { name: "Use current" }));
  await waitFor(() => expect(onError).toHaveBeenCalled());
  expect(screen.getByLabelText("Resolution of conflict 1")).toHaveValue("ours");
}

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("ConflictView with a failing save", () => {
  it("does not stage the file when the save failed", async () => {
    const { onResolved, onError } = setup();
    await pickOursAndFail(onError);
    fireEvent.click(screen.getByRole("button", { name: "Mark as resolved" }));
    // The click retries the write; it fails again, and resolving must not follow.
    await waitFor(() => expect(api.writeWorkingFile).toHaveBeenCalledTimes(2));
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("does not restore the conflict over a failed save", async () => {
    const { onError } = setup();
    await pickOursAndFail(onError);
    fireEvent.click(screen.getByRole("button", { name: "Restore conflict" }));
    await waitFor(() => expect(api.writeWorkingFile).toHaveBeenCalledTimes(2));
    expect(api.restoreConflict).not.toHaveBeenCalled();
  });

  it("keeps the edited text when a reload follows a failed save", async () => {
    const { props, onError, rerender } = setup();
    await pickOursAndFail(onError);
    const reads = vi.mocked(api.readWorkingFile).mock.calls.length;
    rerender(<ConflictView {...props} epoch={1} />);
    // The pending edit guards the reload: no new read, and the resolution stays.
    expect(vi.mocked(api.readWorkingFile).mock.calls.length).toBe(reads);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByLabelText("Resolution of conflict 1")).toHaveValue("ours");
  });

  it("resolves once a later write succeeds, and reloads again afterwards", async () => {
    const { props, onResolved, onError, rerender } = setup();
    await pickOursAndFail(onError);
    vi.mocked(api.writeWorkingFile).mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Mark as resolved" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    // The successful write cleared the pending edit: a bump now reads the disk again.
    const reads = vi.mocked(api.readWorkingFile).mock.calls.length;
    rerender(<ConflictView {...props} epoch={1} />);
    expect(vi.mocked(api.readWorkingFile).mock.calls.length).toBe(reads + 1);
  });
});
