import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import { errorText } from "../../errors";
import { t } from "../../i18n";
import { PREF_RANGES } from "../../prefRanges";
import { PULL_LABEL, type PullChoice } from "../Toolbar";
import { UPDATE_FOUND_EVENT } from "../UpdateNotice";
import { Check, CommitInput, Field, NumberInput, usePrefSetter } from "./fields";
import type { GitConfigAccess } from "./useGitConfig";

type UpdateCheck = { kind: "idle" } | { kind: "checking" } | { kind: "latest" } | { kind: "found"; version: string } | { kind: "error"; reason: string };

/** The app's version, whether it looks for new releases by itself, and a button to look now. */
function UpdateField({ auto, onAuto }: { auto: boolean; onAuto: (on: boolean) => void }) {
  const [version, setVersion] = useState("");
  const [state, setState] = useState<UpdateCheck>({ kind: "idle" });
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);

  const checkNow = async () => {
    setState({ kind: "checking" });
    try {
      const found = await check();
      if (!found) return setState({ kind: "latest" });
      // The card in the corner offers the install.
      window.dispatchEvent(new CustomEvent(UPDATE_FOUND_EVENT, { detail: found }));
      setState({ kind: "found", version: found.version });
    } catch (e) {
      setState({ kind: "error", reason: errorText(e) });
    }
  };

  const status =
    state.kind === "checking"
      ? t("prefs.update.status.checking")
      : state.kind === "latest"
        ? t("prefs.update.status.latest", { version })
        : state.kind === "found"
          ? t("prefs.update.status.found", { version: state.version })
          : state.kind === "error"
            ? t("prefs.update.error.failed", { reason: state.reason })
            : t("prefs.update.status.current", { version });
  return (
    <Field label={t("prefs.update.label")} help={t("prefs.update.help.auto")}>
      <Check checked={auto} onChange={onAuto}>
        {t("prefs.update.option.auto")}
      </Check>
      <button className="btn" disabled={state.kind === "checking"} onClick={() => void checkNow()}>
        {t("prefs.update.action.check")}
      </button>
      <span className="pref-help" role="status">
        {status}
      </span>
    </Field>
  );
}

export function GeneralSection({ git: { g, setGit } }: { git: GitConfigAccess }) {
  const { prefs, update, set } = usePrefSetter();
  return (
    <>
      <Field label={t("prefs.autoFetch.label")} help={t("prefs.autoFetch.help")}>
        <NumberInput value={prefs.autoFetchMinutes} {...PREF_RANGES.autoFetchMinutes} onChange={set("autoFetchMinutes")} />
      </Field>
      <Field label={t("prefs.autoPrune.label")} help={t("prefs.autoPrune.help")}>
        <Check checked={prefs.autoPrune} onChange={set("autoPrune")}>
          {t("prefs.toggle.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.graphCommitLimit.label")} help={t("prefs.graphCommitLimit.help")}>
        <NumberInput value={prefs.graphCommitLimit} {...PREF_RANGES.graphCommitLimit} onChange={set("graphCommitLimit")} />
        <Check checked={prefs.graphLazyLoad} onChange={set("graphLazyLoad")}>
          {t("prefs.graphLazyLoad.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.defaultPull.label")} help={t("prefs.defaultPull.help")}>
        <select className="input" value={prefs.defaultPull} onChange={(e) => update({ defaultPull: e.target.value as PullChoice })}>
          {(Object.keys(PULL_LABEL) as PullChoice[]).map((k) => (
            <option key={k} value={k}>
              {t(PULL_LABEL[k])}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("prefs.rememberTabs.label")} help={t("prefs.rememberTabs.help")}>
        <Check checked={prefs.rememberTabs} onChange={set("rememberTabs")}>
          {t("prefs.toggle.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.defaultBranch.label")} help={t("prefs.defaultBranch.help")}>
        <CommitInput value={g("init.defaultBranch")} placeholder="main" onCommit={(v) => setGit("global", "init.defaultBranch", v || null)} mono />
      </Field>
      <UpdateField auto={prefs.autoUpdateCheck} onAuto={set("autoUpdateCheck")} />
    </>
  );
}
