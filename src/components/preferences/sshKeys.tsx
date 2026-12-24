import { useEffect, useState } from "react";
import { homeDir, join } from "@tauri-apps/api/path";
import { api, type SshKey } from "../../api";
import { errorText } from "../../errors";
import { t } from "../../i18n";
import { GithubLogin } from "../GithubLogin";
import { Check, Field } from "./fields";

/** File-name-safe tag for a profile's key, e.g. its GitHub login. */
export const keySlug = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "") || "gitcrab";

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
export function ExistingKeys(p: {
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

export function GenerateKey(p: {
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
