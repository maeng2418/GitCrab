import { useCallback, useEffect, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import {
  addProfile,
  clearLocalIdentity,
  IDENTITY_EVENT,
  missingIdentityFields,
  removeProfile,
  setSyncGitConfig,
  switchProfile,
  updateProfile,
  useProfiles,
  writeGlobalIdentity,
  type Profile,
} from "../profiles";
import { useDialogs } from "./Dialogs";
import { GithubLogin } from "./GithubLogin";
import { errorText } from "../errors";
import { isDialogOpen } from "../overlayGuard";
import { PREF_RANGES } from "../prefRanges";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import { UPDATE_FOUND_EVENT } from "./UpdateNotice";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir, join } from "@tauri-apps/api/path";
import { api, type EditorApp, type SshKey } from "../api";
import { DEFAULT_PREFS, ZOOM_LEVELS, usePrefs, type Prefs } from "../prefs";
import type { GitConfig } from "../types";
import { LANGUAGES, t, tn } from "../i18n";
import { PULL_LABEL, type PullChoice } from "./Toolbar";

const SECTIONS = [
  { id: "general", label: "prefs.nav.label.general" },
  { id: "profile", label: "prefs.nav.label.profile" },
  { id: "ssh", label: "prefs.nav.label.ssh" },
  { id: "ui", label: "prefs.nav.label.ui" },
  { id: "commit", label: "prefs.nav.label.commit" },
  { id: "signing", label: "prefs.nav.label.signing" },
  { id: "editor", label: "prefs.nav.label.editor" },
  { id: "tools", label: "prefs.nav.label.tools" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function Field({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="pref-field">
      <div className="pref-label">{label}</div>
      <div className="pref-control">
        {children}
        {help && <p className="pref-help">{help}</p>}
      </div>
    </div>
  );
}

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

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/** Text input that commits on blur/Enter so git config is not rewritten per keystroke. */
function CommitInput({ value, placeholder, onCommit, mono }: { value: string; placeholder?: string; onCommit: (v: string) => void; mono?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className={clsx("input", mono && "mono")}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
    />
  );
}

/** Number input that commits on blur/Enter, like CommitInput above: clamping per keystroke
 * made most values untypable (typing "5" toward 5000 jumped to the minimum at once). */
export function NumberInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    // Empty or non-numeric: back to the stored value, nothing committed.
    if (draft.trim() === "" || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, Math.round(n)));
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };
  return (
    <input
      type="number"
      className="input num"
      value={draft}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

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
  return (token.split("/").pop() || token).replace(/\.app$/i, "");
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

/** File-name-safe tag for a profile's key, e.g. its GitHub login. */
const keySlug = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "") || "gitcrab";

/** Name the key gets in GitHub's SSH key list. */
const KEY_TITLE = "GitCrab";

/** Registers a public key with the profile's GitHub account; offers a fresh sign-in when the saved one may not add keys. */
function RegisterKeyButton({ account, publicPath, registered, onError }: { account: string; publicPath: string; registered: boolean; onError: (msg: string) => void }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "needLogin">("idle");
  useEffect(() => {
    if (registered) setState("done");
  }, [registered]);
  const register = async () => {
    setState("busy");
    try {
      await api.githubAddSshKey(account || null, publicPath, KEY_TITLE);
      setState("done");
    } catch (e) {
      const message = errorText(e);
      // Sign-ins made before key upload was supported lack the permission: ask again right here.
      // The backend ends such messages with a word joiner, whatever the language.
      if (account && message.includes("\u2060")) return setState("needLogin");
      onError(message);
      setState("idle");
    }
  };
  if (state === "needLogin") {
    return (
      <div className="ssh-key-login">
        <span className="pref-help">{t("prefs.sshRegister.help.needLogin", { account })}</span>
        <GithubLogin
          account={account}
          label={t("prefs.sshRegister.action.relogin", { account })}
          onLogin={(login) => {
            if (login.toLowerCase() !== account.toLowerCase()) {
              onError(t("prefs.sshRegister.error.wrongAccount", { login, account }));
              return;
            }
            void register();
          }}
        />
      </div>
    );
  }
  return (
    <button
      className="btn small"
      disabled={state !== "idle"}
      title={account ? t("prefs.sshRegister.tooltip.account", { account }) : t("prefs.sshRegister.tooltip.default")}
      onClick={() => void register()}
    >
      {state === "busy"
        ? t("prefs.sshRegister.status.busy")
        : state === "done"
          ? t("prefs.sshRegister.status.done")
          : account
            ? t("prefs.sshRegister.action.registerAccount", { account })
            : t("prefs.sshRegister.action.register")}
    </button>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn small"
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? t("prefs.sshKeys.status.copied") : label}
    </button>
  );
}

/** Key pairs already on this machine: where they live, and a copy button for each public key. */
function ExistingKeys(p: {
  selected: string;
  /** Private key paths that belong to the active profile. */
  owned: string[];
  profileName: string;
  account: string;
  /** Changes when keys were created or registered: the files and GitHub are read again. */
  version: number;
  onUse: (privatePath: string) => void;
  onAdd: (privatePath: string) => void;
  onRemove: (privatePath: string) => void;
  onError: (msg: string) => void;
}) {
  const [keys, setKeys] = useState<SshKey[] | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  // Keys the account already has, so they show as registered instead of offering a doomed upload.
  const [onGithub, setOnGithub] = useState<string[]>([]);
  useEffect(() => {
    let stale = false;
    setOnGithub([]);
    api
      .githubSshKeys(p.account || null)
      .then((list) => !stale && setOnGithub(list))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [p.account, p.version]);
  const isRegistered = (k: SshKey) => onGithub.includes(k.publicKey.split(/\s+/).slice(0, 2).join(" "));
  const ownedKey = p.owned.join("\n");
  useEffect(() => {
    api
      .listSshKeys()
      .then(setKeys)
      .catch(() => setKeys([]));
  }, [ownedKey, p.version]);
  const mine = keys?.filter((k) => p.owned.includes(k.privatePath)) ?? [];
  const others = keys?.filter((k) => !p.owned.includes(k.privatePath)) ?? [];
  const paths = (k: SshKey) => (
    <dl>
      <dt>{t("prefs.sshKeys.label.privateKey")}</dt>
      <dd className="mono small" title={k.privatePath}>
        {k.privatePath}
      </dd>
      <dt>{t("prefs.sshKeys.label.publicKey")}</dt>
      <dd className="mono small" title={k.publicPath}>
        {k.publicPath}
      </dd>
    </dl>
  );
  return (
    <Field label={t("prefs.sshKeys.title")} help={p.profileName ? t("prefs.sshKeys.help.owned", { profile: p.profileName }) : t("prefs.sshKeys.help.ownedCurrent")}>
      {keys === null ? (
        <span className="pref-help">{t("prefs.sshKeys.status.searching")}</span>
      ) : mine.length === 0 ? (
        <span className="pref-help">{t("prefs.sshKeys.empty")}</span>
      ) : (
        <ul className="ssh-keys">
          {mine.map((k) => (
            <li key={k.privatePath} className="ssh-key">
              {paths(k)}
              <div className="row-inline">
                <CopyButton text={k.publicKey} label={t("prefs.sshKeys.action.copyPublic")} />
                <RegisterKeyButton account={p.account} publicPath={k.publicPath} registered={isRegistered(k)} onError={p.onError} />
                {k.privatePath === p.selected ? (
                  <span className="ssh-key-tag on">{t("prefs.sshKeys.status.selected")}</span>
                ) : (
                  <button className="btn small" onClick={() => p.onUse(k.privatePath)}>
                    {t("prefs.sshKeys.action.select")}
                  </button>
                )}
                <button className="btn small ghost" title={t("prefs.sshKeys.tooltip.remove")} onClick={() => p.onRemove(k.privatePath)}>
                  {t("prefs.sshKeys.action.remove")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <button className="link ssh-others-toggle" aria-expanded={showOthers} onClick={() => setShowOthers((v) => !v)}>
          {showOthers ? t("prefs.sshKeys.action.hideOthers") : t("prefs.sshKeys.action.showOthers", { n: others.length })}
        </button>
      )}
      {showOthers && others.length > 0 && (
        <ul className="ssh-keys">
          {others.map((k) => (
            <li key={k.privatePath} className="ssh-key other">
              {paths(k)}
              <div className="row-inline">
                <button className="btn small" onClick={() => p.onAdd(k.privatePath)}>
                  {t("prefs.sshKeys.action.add")}
                </button>
                {k.inConfig && <span className="ssh-key-tag">{t("prefs.sshKeys.status.inConfig")}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

function GenerateKey(p: {
  defaultComment: string;
  agentOn: boolean;
  /** Suggested file name, distinct per profile so keys do not collide. */
  defaultName: string;
  /** GitHub login of the active profile; empty when none is set. */
  account: string;
  onGenerated: (path: string) => void;
  /** The new key was added to the GitHub account. */
  onRegistered: () => void;
  onUse: () => void;
  onError: (msg: string) => void;
}) {
  const [kind, setKind] = useState<"ed25519" | "rsa">("ed25519");
  const [name, setName] = useState(p.defaultName);
  const [comment, setComment] = useState(p.defaultComment);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [register, setRegister] = useState(true);
  const [registered, setRegistered] = useState(false);
  useEffect(() => setComment((c) => c || p.defaultComment), [p.defaultComment]);

  const generate = async () => {
    setBusy(true);
    try {
      const path = await join(await homeDir(), ".ssh", name.trim());
      await api.generateSshKey(path, kind, comment.trim(), passphrase);
      setDone(path);
      setPassphrase("");
      setRegistered(false);
      p.onGenerated(path);
      // The key exists either way; a failed upload is reported and can be retried from the list above.
      if (register && p.account) {
        await api.githubAddSshKey(p.account, `${path}.pub`, KEY_TITLE);
        setRegistered(true);
        p.onRegistered();
      }
    } catch (e) {
      p.onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Field
      label={t("prefs.keygen.label")}
      help={
        done
          ? p.agentOn
            ? t("prefs.keygen.help.doneAgentOn")
            : registered
              ? t("prefs.keygen.help.doneRegistered", { account: p.account })
              : t("prefs.keygen.help.done")
          : t("prefs.keygen.help.intro")
      }
    >
      <div className="keygen">
        <select
          className="input"
          value={kind}
          onChange={(e) => {
            const k = e.target.value as "ed25519" | "rsa";
            setKind(k);
            setName((n) => (n.startsWith("id_") ? `id_${k}_gitcrab` : n));
          }}
          aria-label={t("prefs.keygen.aria.kind")}
        >
          <option value="ed25519">{t("prefs.keygen.option.ed25519")}</option>
          <option value="rsa">RSA 4096</option>
        </select>
        <input
          className="input mono"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t("prefs.keygen.placeholder.fileName")}
          placeholder={t("prefs.keygen.placeholder.fileName")}
        />
        <input
          className="input"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          aria-label={t("prefs.keygen.placeholder.comment")}
          placeholder={t("prefs.keygen.placeholder.comment")}
        />
        <input
          className="input"
          type="password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          aria-label={t("prefs.keygen.placeholder.passphrase")}
          placeholder={t("prefs.keygen.placeholder.passphrase")}
          autoComplete="new-password"
        />
      </div>
      {p.account && (
        <Check checked={register} onChange={setRegister}>
          {t("prefs.keygen.option.register", { account: p.account })}
        </Check>
      )}
      <div className="row-inline">
        <button className="btn primary" disabled={busy || !/^[\w.-]+$/.test(name.trim())} onClick={() => void generate()}>
          {busy ? t("prefs.keygen.status.busy") : t("prefs.keygen.action.generate")}
        </button>
        {done && p.agentOn && (
          <button className="btn" onClick={p.onUse}>
            {t("prefs.keygen.action.useKey")}
          </button>
        )}
      </div>
    </Field>
  );
}

interface Props {
  activeRepo: string | null;
  /** Section to open on (default: 일반). */
  initialSection?: SectionId;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function Preferences({ activeRepo, initialSection, onClose, onError }: Props) {
  const { prefs, update } = usePrefs();
  const { profiles, active, syncGitConfig } = useProfiles();
  const dialogs = useDialogs();
  // Keys of this profile; the selected key always counts as one of them.
  const ownedKeys = [...new Set([...prefs.sshKeys, prefs.sshPrivateKey].filter(Boolean))];
  const withKey = (path: string) => [...new Set([...ownedKeys, path])];
  // A key made again under a path the profile already lists leaves ownedKeys as it was, so the
  // list is told to read the files again.
  const [keysVersion, setKeysVersion] = useState(0);
  const keysChanged = () => setKeysVersion((v) => v + 1);
  const [section, setSection] = useState<SectionId>(initialSection ?? "general");
  const [config, setConfig] = useState<GitConfig | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // A token variable in the shell makes a terminal `gh` ignore the profile's account.
  const [shellToken, setShellToken] = useState<{ variable: string; login: string } | null>(null);
  useEffect(() => {
    api
      .githubShellToken()
      .then(setShellToken)
      .catch(() => {});
  }, []);

  const reloadConfig = useCallback(() => {
    api
      .gitConfig(activeRepo)
      .then(setConfig)
      .catch((e) => onError(errorText(e)));
  }, [activeRepo, onError]);
  useEffect(reloadConfig, [reloadConfig]);

  useEffect(() => {
    // A confirm dialog opened over Preferences owns Escape; closing both would lose the panel.
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !isDialogOpen() && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const setGit = async (scope: "global" | "local", key: string, value: string | null) => {
    try {
      await api.setGitConfig(activeRepo, scope, key, value);
      setSaved(t("prefs.gitConfig.message.saved", { key }));
      if (key.startsWith("user.")) window.dispatchEvent(new Event(IDENTITY_EVENT));
      window.setTimeout(() => setSaved(null), 1500);
      reloadConfig();
    } catch (e) {
      onError(errorText(e));
    }
  };
  const g = (key: string) => config?.global[key] ?? "";
  const l = (key: string) => config?.local[key] ?? "";
  const bool = (v: string) => ["true", "yes", "on", "1"].includes(v.toLowerCase());

  const pickFile = async (title: string): Promise<string | null> => {
    const ssh = await join(await homeDir(), ".ssh");
    const f = await open({ title, defaultPath: ssh, directory: false, multiple: false });
    return typeof f === "string" ? f : null;
  };

  const repoName = activeRepo?.split("/").pop();
  const set =
    <K extends keyof Prefs>(key: K) =>
    (v: Prefs[K]) =>
      update({ [key]: v } as Partial<Prefs>);

  const body: Record<SectionId, ReactNode> = {
    general: (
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
    ),
    profile: (
      <>
        <p className="pref-help">{t("prefs.profiles.help.intro")}</p>
        <Check
          checked={syncGitConfig}
          onChange={(on) =>
            void setSyncGitConfig(on)
              .then(reloadConfig)
              .catch((e) => onError(errorText(e)))
          }
        >
          {t("prefs.profiles.option.syncGitConfig")}
        </Check>
        <p className="pref-help">{t(syncGitConfig ? "prefs.profiles.help.syncOn" : "prefs.profiles.help.syncOff")}</p>
        <div className="profile-list">
          {profiles.map((p) => {
            const isActive = p.id === active?.id;
            const edit = (patch: Partial<Omit<Profile, "id">>) => {
              updateProfile(p.id, patch);
              // The active profile is what ~/.gitconfig mirrors.
              if (isActive && syncGitConfig && ("name" in patch || "email" in patch))
                void writeGlobalIdentity({ ...p, ...patch })
                  .then(reloadConfig)
                  .catch((e) => onError(errorText(e)));
            };
            return (
              <div key={p.id} className={clsx("profile-card", isActive && "active")}>
                <div className="profile-grid">
                  <label>
                    <span>{t("prefs.profiles.label.name")}</span>
                    <CommitInput value={p.label} placeholder={t("prefs.profiles.placeholder.name")} onCommit={(label) => edit({ label })} />
                  </label>
                  <label>
                    <span>{t("prefs.profiles.label.authorName")}</span>
                    <CommitInput value={p.name} onCommit={(name) => edit({ name })} />
                  </label>
                  <label>
                    <span>{t("prefs.profiles.label.email")}</span>
                    <CommitInput value={p.email} onCommit={(email) => edit({ email })} />
                  </label>
                  <label title={t("prefs.profiles.tooltip.github")}>
                    <span>{t("prefs.profiles.label.github")}</span>
                    <CommitInput value={p.github ?? ""} placeholder={t("prefs.profiles.placeholder.github")} mono onCommit={(github) => edit({ github: github.trim() })} />
                  </label>
                  <GithubLogin account="" label={p.github ? t("prefs.profiles.action.loginOther") : t("prefs.profiles.action.login")} onLogin={(github) => edit({ github })} />
                </div>
                {syncGitConfig && missingIdentityFields(p, true).length > 0 && (
                  <p className="profile-note" role="status">
                    {t("prefs.profiles.message.incomplete")}
                  </p>
                )}
                {isActive && p.github && shellToken && shellToken.login.toLowerCase() !== p.github.toLowerCase() && (
                  <p className="profile-note" role="status">
                    {tn("prefs.profiles.message.shellToken", {
                      variable: <code>{shellToken.variable}</code>,
                      login: <strong>{shellToken.login}</strong>,
                      account: <strong>{p.github}</strong>,
                    })}
                  </p>
                )}
                <div className="profile-actions">
                  {isActive ? (
                    <span className="profile-current">{t("prefs.profiles.status.active")}</span>
                  ) : (
                    <>
                      <button className="btn small" onClick={() => void switchProfile(p.id).catch((e) => onError(errorText(e)))}>
                        {t("prefs.profiles.action.switch")}
                      </button>
                      <button
                        className="btn small ghost"
                        onClick={async () => {
                          const ok = await dialogs.confirm({
                            title: t("prefs.profiles.title.delete"),
                            message: t("prefs.profiles.confirm.delete", { name: p.label || p.email || t("prefs.profiles.label.unnamed") }),
                            confirmLabel: t("common.ui.action.delete"),
                          });
                          if (ok) removeProfile(p.id);
                        }}
                      >
                        {t("common.ui.action.delete")}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="profile-add">
          <button className="btn small" title={t("prefs.profiles.tooltip.add")} onClick={() => addProfile()}>
            {t("prefs.profiles.action.add")}
          </button>
        </div>
        {activeRepo && (l("user.name") || l("user.email")) && (
          <div className="profile-override" role="status">
            <p>
              {tn("prefs.profiles.message.override", {
                repo: <strong>{repoName}</strong>,
                name: l("user.name") || (!syncGitConfig && active?.name.trim()) || g("user.name"),
                email: l("user.email") || (!syncGitConfig && active?.email.trim()) || g("user.email"),
              })}
            </p>
            <button
              className="btn small"
              onClick={() =>
                void clearLocalIdentity(activeRepo)
                  .then(reloadConfig)
                  .catch((e) => onError(errorText(e)))
              }
            >
              {t("prefs.profiles.action.clearOverride")}
            </button>
          </div>
        )}
      </>
    ),
    ssh: (
      <>
        <Field label={t("prefs.sshAgent.label")} help={t("prefs.sshAgent.help")}>
          <Check checked={prefs.useSshAgent} onChange={set("useSshAgent")}>
            {t("prefs.toggle.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.sshKey.label")} help={prefs.useSshAgent ? t("prefs.sshKey.help.agentOn") : t("prefs.sshKey.help.agentOff")}>
          <div className="row-inline">
            <button
              className="btn"
              onClick={async () => {
                const f = await pickFile(t("prefs.sshKey.title.pick"));
                if (f) update({ sshPrivateKey: f, sshKeys: withKey(f), useSshAgent: false });
              }}
            >
              {t("prefs.file.action.browse")}
            </button>
            <span className="mono small path-text">{prefs.sshPrivateKey || t("prefs.sshKey.status.none")}</span>
            {prefs.sshPrivateKey && (
              <button className="btn small" onClick={() => update({ sshPrivateKey: "" })}>
                {t("prefs.sshKey.action.clear")}
              </button>
            )}
          </div>
        </Field>
        <ExistingKeys
          selected={prefs.sshPrivateKey}
          owned={ownedKeys}
          profileName={active?.label || active?.email || ""}
          account={active?.github ?? ""}
          version={keysVersion}
          onError={onError}
          onUse={(path) => update({ sshPrivateKey: path, useSshAgent: false })}
          onAdd={(path) => update({ sshKeys: withKey(path) })}
          onRemove={(path) => update({ sshKeys: ownedKeys.filter((k) => k !== path), ...(prefs.sshPrivateKey === path ? { sshPrivateKey: "" } : {}) })}
        />
        <GenerateKey
          defaultComment={g("user.email")}
          account={active?.github ?? ""}
          defaultName={`id_ed25519_${keySlug(active?.github || active?.email.split("@")[0] || "")}`}
          onGenerated={(path) => {
            update({ sshPrivateKey: path, sshKeys: withKey(path), useSshAgent: false });
            keysChanged();
          }}
          onRegistered={keysChanged}
          onUse={() => update({ useSshAgent: false })}
          agentOn={prefs.useSshAgent}
          onError={onError}
        />
      </>
    ),
    ui: (
      <>
        <Field label={t("prefs.language.label")} help={t("prefs.language.help")}>
          <select className="input" value={prefs.language} onChange={(e) => update({ language: e.target.value as Prefs["language"] })}>
            <option value="system">{t("common.ui.option.system")}</option>
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("prefs.theme.label")}>
          <select className="input" value={prefs.theme} onChange={(e) => update({ theme: e.target.value as Prefs["theme"] })}>
            <option value="dark">{t("prefs.theme.option.dark")}</option>
            <option value="light">{t("prefs.theme.option.light")}</option>
            <option value="system">{t("common.ui.option.system")}</option>
          </select>
        </Field>
        <Field label={t("prefs.zoom.label")} help={t("prefs.zoom.help")}>
          <select className="input" value={prefs.zoom} onChange={(e) => update({ zoom: Number(e.target.value) })}>
            {ZOOM_LEVELS.map((z) => (
              <option key={z} value={z}>
                {Math.round(z * 100)}%
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("prefs.toolbarLabels.label")}>
          <Check checked={prefs.showToolbarLabels} onChange={set("showToolbarLabels")}>
            {t("prefs.toggle.option.show")}
          </Check>
        </Field>
        <Field label={t("prefs.dates.label")}>
          <Check checked={prefs.relativeDates} onChange={set("relativeDates")}>
            {t("prefs.dates.option.relative")}
          </Check>
        </Field>
        <Field label={t("prefs.authors.label")} help={t("prefs.authors.help")}>
          <Check checked={prefs.graphAvatars} onChange={set("graphAvatars")}>
            {t("prefs.authors.option.initials")}
          </Check>
          <Check checked={prefs.dimOthers} onChange={set("dimOthers")}>
            {t("prefs.authors.option.dimOthers")}
          </Check>
        </Field>
        <Field label={t("prefs.columns.label")}>
          <div className="check-grid">
            {(
              [
                ["refs", t("prefs.columns.option.refs")],
                ["graph", t("prefs.columns.option.graph")],
                ["message", t("prefs.columns.option.message")],
                ["author", t("prefs.columns.option.author")],
                ["date", t("prefs.columns.option.date")],
                ["sha", "SHA"],
              ] as const
            ).map(([k, label]) => (
              <Check key={k} checked={prefs.columns[k]} onChange={(v) => update({ columns: { ...prefs.columns, [k]: v } })}>
                {label}
              </Check>
            ))}
          </div>
          <button className="btn small" onClick={() => update({ columns: DEFAULT_PREFS.columns, layout: DEFAULT_PREFS.layout })}>
            {t("prefs.columns.action.reset")}
          </button>
        </Field>
      </>
    ),
    commit: (
      <>
        <Field label={t("prefs.commitTemplate.label")} help={t("prefs.commitTemplate.help")}>
          <textarea className="input mono" rows={5} value={prefs.commitTemplate} onChange={(e) => update({ commitTemplate: e.target.value })} placeholder={"feat: \n\nRefs "} />
          <Check checked={prefs.useCommitTemplate} onChange={set("useCommitTemplate")}>
            {t("prefs.commitTemplate.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.pushAfterCommit.label")}>
          <Check checked={prefs.pushAfterCommit} onChange={set("pushAfterCommit")}>
            {t("prefs.pushAfterCommit.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.skipHooks.label")} help={t("prefs.skipHooks.help")}>
          <Check checked={prefs.skipHooks} onChange={set("skipHooks")}>
            {t("prefs.skipHooks.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.stripComments.label")} help={t("prefs.stripComments.help")}>
          <Check checked={prefs.stripComments} onChange={set("stripComments")}>
            {t("prefs.stripComments.option.on")}
          </Check>
        </Field>
      </>
    ),
    signing: (
      <>
        <Field label={t("prefs.signCommits.label")} help={t("prefs.signCommits.help")}>
          <Check checked={bool(g("commit.gpgsign"))} onChange={(v) => setGit("global", "commit.gpgsign", v ? "true" : null)}>
            {t("prefs.signCommits.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.signTags.label")} help={t("prefs.signTags.help")}>
          <Check checked={bool(g("tag.gpgsign"))} onChange={(v) => setGit("global", "tag.gpgsign", v ? "true" : null)}>
            {t("prefs.signTags.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.signFormat.label")}>
          <select className="input" value={g("gpg.format") || "openpgp"} onChange={(e) => setGit("global", "gpg.format", e.target.value === "openpgp" ? null : e.target.value)}>
            <option value="openpgp">OpenPGP (GPG)</option>
            <option value="ssh">SSH</option>
            <option value="x509">X.509</option>
          </select>
        </Field>
        <Field label={t("prefs.signingKey.label")} help={g("gpg.format") === "ssh" ? t("prefs.signingKey.help.ssh") : t("prefs.signingKey.help.gpg")}>
          <div className="row-inline grow">
            <CommitInput value={g("user.signingkey")} onCommit={(v) => setGit("global", "user.signingkey", v || null)} mono />
            {g("gpg.format") === "ssh" && (
              <button
                className="btn"
                onClick={async () => {
                  const f = await pickFile(t("prefs.signingKey.title.pick"));
                  if (f) await setGit("global", "user.signingkey", f);
                }}
              >
                {t("prefs.file.action.browse")}
              </button>
            )}
          </div>
        </Field>
      </>
    ),
    editor: (
      <>
        <Field label={t("prefs.fontSize.label")}>
          <NumberInput value={prefs.diffFontSize} {...PREF_RANGES.diffFontSize} onChange={set("diffFontSize")} />
        </Field>
        <Field label={t("prefs.tabSize.label")}>
          <NumberInput value={prefs.tabSize} {...PREF_RANGES.tabSize} onChange={set("tabSize")} />
        </Field>
        <Field label={t("prefs.wordWrap.label")}>
          <Check checked={prefs.wordWrap} onChange={set("wordWrap")}>
            {t("prefs.wordWrap.option.on")}
          </Check>
        </Field>
        <Field label={t("prefs.lineNumbers.label")}>
          <Check checked={prefs.showLineNumbers} onChange={set("showLineNumbers")}>
            {t("prefs.toggle.option.show")}
          </Check>
        </Field>
      </>
    ),
    tools: (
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
    ),
  };

  return (
    <div className="prefs" role="dialog" aria-modal="true" aria-label={t("prefs.nav.aria.dialog")}>
      <aside className="prefs-nav">
        <button className="btn ghost prefs-exit" onClick={onClose}>
          {t("prefs.nav.action.close")}
        </button>
        {SECTIONS.map((s) => (
          <button key={s.id} className={clsx("prefs-nav-item", section === s.id && "active")} onClick={() => setSection(s.id)}>
            {t(s.label)}
          </button>
        ))}
      </aside>
      <main className="prefs-body">
        <h2>{t(SECTIONS.find((s) => s.id === section)!.label)}</h2>
        {body[section]}
        {saved && <div className="saved-pill">{saved}</div>}
      </main>
    </div>
  );
}
