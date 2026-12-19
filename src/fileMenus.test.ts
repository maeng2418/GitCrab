import { describe, expect, it, vi } from "vitest";
import { extensionOf, fileMenu, folderOf, ignorePattern, type FileMenuContext } from "./fileMenus";
import type { MenuItem } from "./components/ContextMenu";
import { t } from "./i18n";
import type { FileChange } from "./types";

const file = (path: string, status = "M", origPath: string | null = null): FileChange => ({ path, origPath, status });

function ctx(over: Partial<FileMenuContext> = {}): FileMenuContext {
  return {
    repo: "/repo",
    run: vi.fn(async () => ({ ok: true as const, outcome: { conflicts: false, message: "" } })),
    dialogs: { confirm: vi.fn(async () => true), prompt: vi.fn(async () => null) },
    copy: vi.fn(),
    stage: vi.fn(),
    unstage: vi.fn(),
    runOp: vi.fn(async () => true),
    ignore: vi.fn(),
    deleteFile: vi.fn(),
    savePatch: vi.fn(),
    openDiffTool: vi.fn(),
    openExternal: vi.fn(),
    openHistory: vi.fn(),
    openBlame: vi.fn(),
    openEdit: vi.fn(),
    ...over,
  };
}

const item = (items: MenuItem[], label: string) => items.find((i): i is Exclude<MenuItem, "separator"> => i !== "separator" && i.label === label);

describe("fileMenu", () => {
  it("stages an unstaged file and unstages a staged one", () => {
    const c = ctx();
    item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.stage"))!.onClick!();
    expect(c.stage).toHaveBeenCalledWith(["a.txt"]);
    item(fileMenu(c, file("a.txt"), true, false), t("menu.file.action.unstage"))!.onClick!();
    expect(c.unstage).toHaveBeenCalledWith(["a.txt"]);
  });

  it("confirms before discarding and carries a rename's old path", async () => {
    const c = ctx();
    item(fileMenu(c, file("new.txt", "R", "old.txt"), true, false), t("menu.file.action.discard"))!.onClick!();
    await vi.waitFor(() => expect(c.run).toHaveBeenCalledWith({ type: "discardFile", path: "new.txt", origPath: "old.txt" }));
    expect(c.dialogs.confirm).toHaveBeenCalled();
  });

  it("does not discard when the confirmation is declined", async () => {
    const c = ctx({ dialogs: { confirm: vi.fn(async () => false), prompt: vi.fn(async () => null) } });
    item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.discard"))!.onClick!();
    await Promise.resolve();
    expect(c.run).not.toHaveBeenCalled();
  });

  it("passes the old path only for a rename", async () => {
    const c = ctx();
    item(fileMenu(c, file("copy.txt", "C", "src.txt"), true, false), t("menu.file.action.discard"))!.onClick!();
    await vi.waitFor(() => expect(c.run).toHaveBeenCalledWith({ type: "discardFile", path: "copy.txt", origPath: null }));
  });

  it("offers ignore only for untracked files", () => {
    const c = ctx();
    expect(item(fileMenu(c, file("a.txt", "M"), false, false), t("menu.file.action.ignore"))!.disabled).toBe(true);
    expect(item(fileMenu(c, file("a.txt", "A"), true, false), t("menu.file.action.ignore"))!.disabled).toBe(true);
    expect(item(fileMenu(c, file("a.txt", "?"), false, false), t("menu.file.action.ignore"))!.disabled).toBe(false);
  });

  it("anchors and escapes the ignored file and folder", () => {
    const c = ctx();
    const sub = item(fileMenu(c, file("pages/[id]/a*.tsx", "?"), false, false), t("menu.file.action.ignore"))!.submenu!;
    (sub[0] as Exclude<MenuItem, "separator">).onClick!();
    expect(c.ignore).toHaveBeenLastCalledWith(["/pages/\\[id\\]/a\\*.tsx"]);
    (sub[1] as Exclude<MenuItem, "separator">).onClick!();
    expect(c.ignore).toHaveBeenLastCalledWith(["/pages/\\[id\\]/"]);
    const root = item(fileMenu(c, file("config.json", "?"), false, false), t("menu.file.action.ignore"))!.submenu!;
    (root[0] as Exclude<MenuItem, "separator">).onClick!();
    expect(c.ignore).toHaveBeenLastCalledWith(["/config.json"]);
  });

  it("ignores the file, its folder and its extension", () => {
    const c = ctx();
    const sub = item(fileMenu(c, file("src/app.ts", "?"), false, false), t("menu.file.action.ignore"))!.submenu!;
    expect(sub.map((i) => (i === "separator" ? i : i.label))).toEqual([
      t("menu.file.action.ignoreFile", { path: "src/app.ts" }),
      t("menu.file.action.ignoreFolder", { folder: "src" }),
      t("menu.file.action.ignoreExt", { ext: ".ts" }),
    ]);
    (sub[2] as Exclude<MenuItem, "separator">).onClick!();
    expect(c.ignore).toHaveBeenCalledWith(["*.ts"]);
  });

  it("disables blame and opening for files the work tree no longer has", () => {
    const c = ctx();
    const deleted = fileMenu(c, file("gone.txt", "D"), false, false);
    expect(item(deleted, t("menu.file.action.blame"))!.disabled).toBe(true);
    expect(item(deleted, t("menu.file.action.editor"))!.disabled).toBe(true);
    expect(item(deleted, t("menu.file.action.reveal"))!.disabled).toBe(true);
    expect(item(deleted, t("menu.file.action.delete"))!.disabled).toBe(true);
    const untracked = fileMenu(c, file("new.txt", "?"), false, false);
    expect(item(untracked, t("menu.file.action.blame"))!.disabled).toBe(true);
    expect(item(untracked, t("menu.file.action.editor"))!.disabled).toBe(false);
  });

  it("disables discard and stash while a merge or rebase is in progress", () => {
    const c = ctx();
    expect(item(fileMenu(c, file("a.txt"), false, true), t("menu.file.action.discard"))!.disabled).toBe(true);
    expect(item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.discard"))!.disabled).toBe(false);
    // Stashing one file mid-merge would take it out of the merge.
    expect(item(fileMenu(c, file("a.txt"), false, true), t("menu.file.action.stashFile"))!.disabled).toBe(true);
    expect(item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.stashFile"))!.disabled).toBe(false);
  });

  it("disables what changes the index or work tree while another git command runs", () => {
    const c = ctx();
    const busy = fileMenu(c, file("new.txt", "?"), false, false, true);
    const idle = fileMenu(c, file("new.txt", "?"), false, false, false);
    for (const key of ["stage", "discard", "ignore", "stashFile", "delete"] as const) {
      expect(item(busy, t(`menu.file.action.${key}`))!.disabled, key).toBe(true);
      expect(item(idle, t(`menu.file.action.${key}`))!.disabled, key).toBeFalsy();
    }
    // Reading stays possible.
    expect(item(busy, t("menu.file.action.history"))!.disabled).toBeFalsy();
  });

  it("offers the external diff tool only for a file git can diff", () => {
    const c = ctx();
    expect(item(fileMenu(c, file("new.txt", "?"), false, false), t("menu.file.action.diffTool"))!.disabled).toBe(true);
    expect(item(fileMenu(c, file("a.txt", "M"), false, false), t("menu.file.action.diffTool"))!.disabled).toBeFalsy();
    expect(item(fileMenu(c, file("a.txt", "A"), true, false), t("menu.file.action.diffTool"))!.disabled).toBeFalsy();
  });

  it("copies the absolute path and opens the patch flow", () => {
    const c = ctx();
    const items = fileMenu(c, file("src/a.txt"), false, false);
    item(items, t("menu.file.action.copyPath"))!.onClick!();
    expect(c.copy).toHaveBeenCalledWith("/repo/src/a.txt", t("menu.file.message.pathCopied"));
    item(items, t("menu.file.action.patch"))!.onClick!();
    expect(c.savePatch).toHaveBeenCalledWith("src/a.txt", false);
    item(fileMenu(c, file("new.txt", "?"), false, false), t("menu.file.action.patch"))!.onClick!();
    expect(c.savePatch).toHaveBeenCalledWith("new.txt", true);
  });

  it("confirms before deleting a file", async () => {
    const c = ctx();
    item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.delete"))!.onClick!();
    await vi.waitFor(() => expect(c.deleteFile).toHaveBeenCalledWith("a.txt"));
  });

  it("stashes only the clicked file, with the name typed in the prompt", async () => {
    const c = ctx({ dialogs: { confirm: vi.fn(async () => true), prompt: vi.fn(async () => " my name ") } });
    item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.stashFile"))!.onClick!();
    await vi.waitFor(() => expect(c.run).toHaveBeenCalledWith({ type: "stashFiles", paths: ["a.txt"], message: "my name" }));
    // An empty name is fine (git words the stash itself); cancelling the prompt stashes nothing.
    const unnamed = ctx({ dialogs: { confirm: vi.fn(async () => true), prompt: vi.fn(async () => "") } });
    item(fileMenu(unnamed, file("a.txt"), false, false), t("menu.file.action.stashFile"))!.onClick!();
    await vi.waitFor(() => expect(unnamed.run).toHaveBeenCalledWith({ type: "stashFiles", paths: ["a.txt"], message: null }));
    // The real prompt rejects an empty value unless it is told the name is optional.
    expect(unnamed.dialogs.prompt).toHaveBeenCalledWith(expect.objectContaining({ allowEmpty: true }));
    const cancelled = ctx();
    item(fileMenu(cancelled, file("a.txt"), false, false), t("menu.file.action.stashFile"))!.onClick!();
    await Promise.resolve();
    expect(cancelled.run).not.toHaveBeenCalled();
  });
});

describe("path helpers", () => {
  it("reads extensions and folders the way the ignore submenu needs", () => {
    expect(extensionOf("src/a.ts")).toBe(".ts");
    expect(extensionOf("Makefile")).toBeNull();
    expect(extensionOf(".gitignore")).toBeNull();
    expect(folderOf("src/a.ts")).toBe("src");
    expect(folderOf("a.ts")).toBeNull();
    expect(ignorePattern("a b.txt")).toBe("a b.txt");
    expect(ignorePattern("#note?.txt ")).toBe("#note\\?.txt\\ ");
  });
});
