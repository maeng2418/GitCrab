import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type EditorApp } from "../../api";
import { errorText } from "../../errors";
import { t } from "../../i18n";
import { CommitInput, Field, usePrefSetter } from "./fields";
import type { GitConfigAccess } from "./useGitConfig";

const TOOLS: [string, string][] = [
  ["vscode", "Visual Studio Code"],
  ["opendiff", "FileMerge (Xcode)"],
  ["smerge", "Sublime Merge"],
  ["bc", "Beyond Compare"],
  ["kdiff3", "KDiff3"],
  ["meld", "Meld"],
  ["p4merge", "P4Merge"],
  ["vimdiff", "vimdiff"],
];

function ToolSelect({ value, onChange, configured }: { value: string; onChange: (v: string) => void; configured: string }) {
  const known = value === "" || TOOLS.some(([id]) => id === value);
  return (
    <div className="row-inline">
      <select className="input" value={known ? value : "__custom"} onChange={(e) => onChange(e.target.value === "__custom" ? value || "mytool" : e.target.value)}>
        <option value="">{configured ? t("prefs.toolSelect.option.gitConfig", { tool: configured }) : t("prefs.toolSelect.option.gitConfigUnset")}</option>
        {TOOLS.map(([id, label]) => (
          <option key={id} value={id}>
            {id === "vimdiff" ? t("prefs.toolSelect.option.vimdiff") : label}
          </option>
        ))}
        <option value="__custom">{t("prefs.toolSelect.option.custom")}</option>
      </select>
      {!known && <CommitInput value={value} onCommit={onChange} mono placeholder={t("prefs.toolSelect.placeholder.custom")} />}
    </div>
  );
}

/** Label for a command outside the detected list: the app or program name from its path. */
function editorLabel(command: string): string {
  const quoted = command.match(/'([^']+)'/);
  const token = quoted ? quoted[1] : command.split(/\s+/)[0];
  const parts = token.split("/");
  // VS Code forks keep the CLI name `code` inside their bundle, so the bundle names the app.
  const bundle = parts.find((p) => /\.app$/i.test(p));
  return (bundle ?? (parts.pop() || token)).replace(/\.app$/i, "");
}

/** Picks an installed editor; Browse… opens a file dialog to choose any app. */
function EditorSelect({ value, onChange, onError }: { value: string; onChange: (v: string) => void; onError: (msg: string) => void }) {
  const [editors, setEditors] = useState<EditorApp[]>([]);
  useEffect(() => {
    api
      .detectEditors()
      .then(setEditors)
      .catch(() => {});
  }, []);
  const known = editors.some((e) => e.command === value);
  const browse = async () => {
    const mac = /Mac/.test(navigator.platform);
    const picked = await open({
      title: t("prefs.editorApp.title.pick"),
      directory: false,
      multiple: false,
      // Without the .app filter macOS treats bundles as folders and won't let one be picked.
      ...(mac ? { defaultPath: "/Applications", filters: [{ name: "Application", extensions: ["app"] }] } : {}),
    });
    if (typeof picked !== "string") return;
    try {
      onChange(await api.resolveEditorApp(picked));
    } catch (e) {
      onError(errorText(e));
    }
  };
  return (
    <select className="input" value={value || "__browse"} onChange={(e) => (e.target.value === "__browse" ? void browse() : onChange(e.target.value))}>
      {editors.map((ed) => (
        <option key={ed.command} value={ed.command}>
          {ed.name}
        </option>
      ))}
      {!known && value && <option value={value}>{editorLabel(value)}</option>}
      <option value="__browse">{t("prefs.file.action.browse")}</option>
    </select>
  );
}

export function ToolsSection({ git: { g, l }, onError }: { git: GitConfigAccess; onError: (msg: string) => void }) {
  const { prefs, update } = usePrefSetter();
  return (
    <>
      <Field label={t("prefs.editorApp.label")} help={t("prefs.editorApp.help")}>
        <EditorSelect value={prefs.editorCommand} onChange={(v) => update({ editorCommand: v })} onError={onError} />
      </Field>
      <Field label={t("prefs.terminalApp.label")} help={t("prefs.terminalApp.help")}>
        <CommitInput value={prefs.terminalApp} placeholder="Terminal" onCommit={(v) => update({ terminalApp: v })} />
      </Field>
      <Field label={t("prefs.diffTool.label")} help={t("prefs.diffTool.help")}>
        <ToolSelect value={prefs.diffTool} onChange={(v) => update({ diffTool: v })} configured={g("diff.tool") || l("diff.tool")} />
      </Field>
      <Field label={t("prefs.mergeTool.label")} help={t("prefs.mergeTool.help")}>
        <ToolSelect value={prefs.mergeTool} onChange={(v) => update({ mergeTool: v })} configured={g("merge.tool") || l("merge.tool")} />
      </Field>
    </>
  );
}
