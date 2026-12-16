import { describe, expect, it, vi } from "vitest";
import { extensionOf, fileMenu, folderOf, type FileMenuContext } from "./fileMenus";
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

  it("ignores the file, its folder and its extension", () => {
    const c = ctx();
    const sub = item(fileMenu(c, file("src/app.ts"), false, false), t("menu.file.action.ignore"))!.submenu!;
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
    const untracked = fileMenu(c, file("new.txt", "?"), false, false);
    expect(item(untracked, t("menu.file.action.blame"))!.disabled).toBe(true);
    expect(item(untracked, t("menu.file.action.editor"))!.disabled).toBe(false);
  });

  it("disables discard while a merge or rebase is in progress", () => {
    const c = ctx();
    expect(item(fileMenu(c, file("a.txt"), false, true), t("menu.file.action.discard"))!.disabled).toBe(true);
    expect(item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.discard"))!.disabled).toBe(false);
  });

  it("copies the absolute path and opens the patch flow", () => {
    const c = ctx();
    const items = fileMenu(c, file("src/a.txt"), false, false);
    item(items, t("menu.file.action.copyPath"))!.onClick!();
    expect(c.copy).toHaveBeenCalledWith("/repo/src/a.txt", t("menu.file.message.pathCopied"));
    item(items, t("menu.file.action.patch"))!.onClick!();
    expect(c.savePatch).toHaveBeenCalledWith("src/a.txt");
  });

  it("confirms before deleting a file", async () => {
    const c = ctx();
    item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.delete"))!.onClick!();
    await vi.waitFor(() => expect(c.deleteFile).toHaveBeenCalledWith("a.txt"));
  });

  it("stashes only the clicked file", () => {
    const c = ctx();
    item(fileMenu(c, file("a.txt"), false, false), t("menu.file.action.stashFile"))!.onClick!();
    expect(c.run).toHaveBeenCalledWith({ type: "stashFiles", paths: ["a.txt"], message: null });
  });
});

describe("path helpers", () => {
  it("reads extensions and folders the way the ignore submenu needs", () => {
    expect(extensionOf("src/a.ts")).toBe(".ts");
    expect(extensionOf("Makefile")).toBeNull();
    expect(extensionOf(".gitignore")).toBeNull();
    expect(folderOf("src/a.ts")).toBe("src");
    expect(folderOf("a.ts")).toBeNull();
  });
});