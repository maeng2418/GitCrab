import { useCallback, useEffect, useState, type ReactNode } from "react";
import { addProfile, IDENTITY_EVENT, removeProfile, switchProfile, updateProfile, useProfiles, writeGlobalIdentity, type Profile } from "../profiles";
import { useDialogs } from "./Dialogs";
import { GithubLogin } from "./GithubLogin";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir, join } from "@tauri-apps/api/path";
import { api, type SshKey } from "../api";
import { DEFAULT_PREFS, ZOOM_LEVELS, usePrefs, type Prefs } from "../prefs";
import type { GitConfig } from "../types";
import { PULL_LABEL, type PullChoice } from "./Toolbar";

const SECTIONS = [
  { id: "general", label: "일반" },
  { id: "profile", label: "프로필" },
  { id: "ssh", label: "SSH" },
  { id: "ui", label: "UI 설정" },
  { id: "commit", label: "커밋" },
  { id: "signing", label: "커밋 서명" },
  { id: "editor", label: "에디터" },
  { id: "tools", label: "외부 도구" },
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
      className={`input${mono ? " mono" : ""}`}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
    />
  );
}

function NumberInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      className="input num"
      value={value}
      min={min}
      max={max}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, Math.round(n))));
      }}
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
  ["vimdiff", "vimdiff (터미널)"],
];

function ToolSelect({ value, onChange, configured }: { value: string; onChange: (v: string) => void; configured: string }) {
  const known = value === "" || TOOLS.some(([id]) => id === value);
  return (
    <div className="row-inline">
      <select className="input" value={known ? value : "__custom"} onChange={(e) => onChange(e.target.value === "__custom" ? value || "mytool" : e.target.value)}>
        <option value="">git 설정 사용{configured ? ` (${configured})` : " (미설정)"}</option>
        {TOOLS.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
        <option value="__custom">직접 입력…</option>
      </select>
      {!known && <CommitInput value={value} onCommit={onChange} mono placeholder="git 도구 이름" />}
    </div>
  );
}

/** File-name-safe tag for a profile's key, e.g. its GitHub login. */
const keySlug = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "") || "gitcrab";

/** Name the key gets in GitHub's SSH key list. */
const KEY_TITLE = "GitCrab";

function PublicKey({ privateKey }: { privateKey: string }) {
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setKey(null);
    setError(null);
    api.readPublicKey(privateKey).then(setKey).catch((e) => setError(String(e)));
  }, [privateKey]);
  return (
    <Field label="SSH 공개키" help={error ?? "GitHub·GitLab 등의 SSH 키 설정에 붙여 넣어 등록하세요."}>
      {key && <textarea className="input mono pubkey" readOnly rows={3} value={key} onFocus={(e) => e.currentTarget.select()} />}
      <div className="row-inline">
        <button
          className="btn small"
          disabled={!key}
          onClick={() => {
            if (!key) return;
            void navigator.clipboard.writeText(key);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "복사됨" : "공개키 복사"}
        </button>
      </div>
    </Field>
  );
}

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
      const message = String(e).replace(/^Error: /, "");
      // Sign-ins made before key upload was supported lack the permission: ask again right here.
      if (account && message.includes("GitHub 로그인")) return setState("needLogin");
      onError(message);
      setState("idle");
    }
  };
  if (state === "needLogin") {
    return (
      <div className="ssh-key-login">
        <span className="pref-help">저장된 {account} 로그인에 SSH 키 등록 권한이 없습니다. 한 번 더 로그인하면 바로 등록합니다.</span>
        <GithubLogin
          account={account}
          label={`${account} 계정으로 다시 로그인`}
          onLogin={(login) => {
            if (login.toLowerCase() !== account.toLowerCase()) {
              onError(`브라우저에서 ${login} 계정으로 승인되었습니다. GitHub에서 ${account} 계정으로 바꾼 뒤 다시 시도하세요.`);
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
      title={account ? `GitHub ${account} 계정의 SSH 키로 등록합니다` : "gh 기본 계정의 SSH 키로 등록합니다. 프로필에 GitHub 계정을 지정하면 그 계정에 등록합니다."}
      onClick={() => void register()}
    >
      {state === "busy" ? "등록 중…" : state === "done" ? "GitHub에 등록됨" : account ? `GitHub(${account})에 등록` : "GitHub에 등록"}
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
      {copied ? "복사됨" : label}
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
  }, [p.account]);
  const isRegistered = (k: SshKey) => onGithub.includes(k.publicKey.split(/\s+/).slice(0, 2).join(" "));
  const ownedKey = p.owned.join("\n");
  useEffect(() => {
    api.listSshKeys().then(setKeys).catch(() => setKeys([]));
  }, [ownedKey]);
  const mine = keys?.filter((k) => p.owned.includes(k.privatePath)) ?? [];
  const others = keys?.filter((k) => !p.owned.includes(k.privatePath)) ?? [];
  const paths = (k: SshKey) => (
    <dl>
      <dt>개인키</dt>
      <dd className="mono small" title={k.privatePath}>
        {k.privatePath}
      </dd>
      <dt>공개키</dt>
      <dd className="mono small" title={k.publicPath}>
        {k.publicPath}
      </dd>
    </dl>
  );
  return (
    <Field label="이 프로필의 SSH 키" help={`"${p.profileName}" 프로필에서 만들었거나 추가한 키만 보입니다. 다른 프로필에는 보이지 않습니다.`}>
      {keys === null ? (
        <span className="pref-help">찾는 중…</span>
      ) : mine.length === 0 ? (
        <span className="pref-help">이 프로필에 지정된 키가 없습니다. 아래에서 새로 만들거나 이 Mac의 키를 추가하세요.</span>
      ) : (
        <ul className="ssh-keys">
          {mine.map((k) => (
            <li key={k.privatePath} className="ssh-key">
              {paths(k)}
              <div className="row-inline">
                <CopyButton text={k.publicKey} label="공개키 복사" />
                <RegisterKeyButton account={p.account} publicPath={k.publicPath} registered={isRegistered(k)} onError={p.onError} />
                {k.privatePath === p.selected ? (
                  <span className="ssh-key-tag on">선택됨</span>
                ) : (
                  <button className="btn small" onClick={() => p.onUse(k.privatePath)}>
                    개인키로 선택
                  </button>
                )}
                <button className="btn small ghost" title="이 프로필 목록에서만 뺍니다. 키 파일은 지우지 않습니다." onClick={() => p.onRemove(k.privatePath)}>
                  목록에서 빼기
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <button className="link ssh-others-toggle" aria-expanded={showOthers} onClick={() => setShowOthers((v) => !v)}>
          {showOthers ? "이 Mac의 다른 키 숨기기" : `이 Mac의 다른 키 ${others.length}개에서 추가…`}
        </button>
      )}
      {showOthers && others.length > 0 && (
        <ul className="ssh-keys">
          {others.map((k) => (
            <li key={k.privatePath} className="ssh-key other">
              {paths(k)}
              <div className="row-inline">
                <button className="btn small" onClick={() => p.onAdd(k.privatePath)}>
                  이 프로필에 추가
                </button>
                {k.inConfig && <span className="ssh-key-tag">~/.ssh/config에서 사용</span>}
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
      }
    } catch (e) {
      p.onError(String(e).replace(/^Error: /, ""));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Field
      label="SSH 키 생성"
      help={
        done
          ? p.agentOn
            ? "새 키를 만들고 개인키로 선택했습니다. git이 이 키를 쓰게 하려면 'SSH agent 사용'을 끄세요."
            : registered
              ? `새 키를 만들어 개인키로 선택하고 GitHub ${p.account} 계정에 등록했습니다.`
              : "새 키를 만들고 개인키로 선택했습니다. 위 공개키를 원격 서비스에 등록하세요."
          : "~/.ssh 아래에 새 키 쌍을 만듭니다 (ssh-keygen). 같은 이름의 파일이 있으면 덮어쓰지 않습니다."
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
          aria-label="키 종류"
        >
          <option value="ed25519">Ed25519 (권장)</option>
          <option value="rsa">RSA 4096</option>
        </select>
        <input className="input mono" value={name} onChange={(e) => setName(e.target.value)} aria-label="파일 이름" placeholder="파일 이름" />
        <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} aria-label="주석 (보통 이메일)" placeholder="주석 (보통 이메일)" />
        <input
          className="input"
          type="password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          aria-label="암호 (선택)"
          placeholder="암호 (선택)"
          autoComplete="new-password"
        />
      </div>
      {p.account && (
        <Check checked={register} onChange={setRegister}>
          만든 키를 GitHub {p.account} 계정에 바로 등록
        </Check>
      )}
      <div className="row-inline">
        <button className="btn primary" disabled={busy || !/^[\w.-]+$/.test(name.trim())} onClick={() => void generate()}>
          {busy ? "생성 중…" : "키 생성"}
        </button>
        {done && p.agentOn && (
          <button className="btn" onClick={p.onUse}>
            이 키 사용 (agent 끄기)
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
  const { profiles, active } = useProfiles();
  const dialogs = useDialogs();
  // Keys of this profile; the selected key always counts as one of them.
  const ownedKeys = [...new Set([...prefs.sshKeys, prefs.sshPrivateKey].filter(Boolean))];
  const withKey = (path: string) => [...new Set([...ownedKeys, path])];
  const [section, setSection] = useState<SectionId>(initialSection ?? "general");
  const [config, setConfig] = useState<GitConfig | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const reloadConfig = useCallback(() => {
    api.gitConfig(activeRepo).then(setConfig).catch((e) => onError(String(e)));
  }, [activeRepo, onError]);
  useEffect(reloadConfig, [reloadConfig]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const setGit = async (scope: "global" | "local", key: string, value: string | null) => {
    try {
      await api.setGitConfig(activeRepo, scope, key, value);
      setSaved(`${key} 저장됨`);
      if (key.startsWith("user.")) window.dispatchEvent(new Event(IDENTITY_EVENT));
      window.setTimeout(() => setSaved(null), 1500);
      reloadConfig();
    } catch (e) {
      onError(String(e));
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
  const set = <K extends keyof Prefs>(key: K) => (v: Prefs[K]) => update({ [key]: v } as Partial<Prefs>);

  const body: Record<SectionId, ReactNode> = {
    general: (
      <>
        <Field label="자동 Fetch 주기" help="분 단위, 0~60 (0이면 끔). 열려 있는 탭의 모든 원격을 fetch합니다.">
          <NumberInput value={prefs.autoFetchMinutes} min={0} max={60} onChange={set("autoFetchMinutes")} />
        </Field>
        <Field label="Auto-Prune" help="Fetch 시 원격에서 삭제된 브랜치를 정리합니다 (--prune).">
          <Check checked={prefs.autoPrune} onChange={set("autoPrune")}>
            사용
          </Check>
        </Field>
        <Field label="그래프 초기 커밋 수" help="100~50000. 처음 열 때 불러오는 커밋 수입니다. 값을 키우면 큰 저장소에서 느려질 수 있습니다.">
          <NumberInput value={prefs.graphCommitLimit} min={100} max={50000} onChange={set("graphCommitLimit")} />
        </Field>
        <Check checked={prefs.graphLazyLoad} onChange={set("graphLazyLoad")}>
          그래프 끝까지 스크롤하면 이전 커밋 자동으로 더 불러오기
        </Check>
        <Field label="기본 Pull 동작" help="툴바 Pull 버튼을 누를 때 실행할 작업입니다.">
          <select className="input" value={prefs.defaultPull} onChange={(e) => update({ defaultPull: e.target.value as PullChoice })}>
            {(Object.keys(PULL_LABEL) as PullChoice[]).map((k) => (
              <option key={k} value={k}>
                {PULL_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="탭 기억하기" help="다시 실행할 때 열려 있던 탭을 복원합니다.">
          <Check checked={prefs.rememberTabs} onChange={set("rememberTabs")}>
            사용
          </Check>
        </Field>
        <Field label="기본 브랜치 이름" help="새 저장소를 만들 때 사용합니다 (전역 git config init.defaultBranch).">
          <CommitInput value={g("init.defaultBranch")} placeholder="main" onCommit={(v) => setGit("global", "init.defaultBranch", v || null)} mono />
        </Field>
      </>
    ),
    profile: (
      <>
        <p className="pref-help">
          프로필마다 환경설정, 열어 둔 탭, 최근 저장소가 따로 저장됩니다. 프로필을 전환하면 그 프로필의 작성자가 ~/.gitconfig(user.name /
          user.email)에 기록되고, 화면이 그 프로필의 탭과 설정으로 바뀝니다. SSH 키는 각 프로필의 SSH 설정에서 지정합니다. GitHub 계정을 적으면 Clone
          창의 저장소 목록이 그 계정 것으로 나옵니다.
        </p>
        <div className="profile-list">
          {profiles.map((p) => {
            const isActive = p.id === active?.id;
            const edit = (patch: Partial<Omit<Profile, "id">>) => {
              updateProfile(p.id, patch);
              // The active profile is what ~/.gitconfig mirrors.
              if (isActive && ("name" in patch || "email" in patch)) void writeGlobalIdentity({ ...p, ...patch }).then(reloadConfig).catch((e) => onError(String(e)));
            };
            return (
              <div key={p.id} className={`profile-card${isActive ? " active" : ""}`}>
                <div className="profile-grid">
                  <label>
                    <span>프로필 이름</span>
                    <CommitInput value={p.label} placeholder="회사 / 개인" onCommit={(label) => edit({ label })} />
                  </label>
                  <label>
                    <span>작성자 이름 (user.name)</span>
                    <CommitInput value={p.name} onCommit={(name) => edit({ name })} />
                  </label>
                  <label>
                    <span>이메일 (user.email)</span>
                    <CommitInput value={p.email} onCommit={(email) => edit({ email })} />
                  </label>
                  <label title="Clone 창의 GitHub 저장소 목록을 이 계정으로 불러옵니다.">
                    <span>GitHub 계정 (선택)</span>
                    <CommitInput value={p.github ?? ""} placeholder="비우면 gh 기본 계정" mono onCommit={(github) => edit({ github: github.trim() })} />
                  </label>
                  <GithubLogin account="" label={p.github ? "다른 계정으로 로그인" : "GitHub 로그인"} onLogin={(github) => edit({ github })} />
                </div>
                <div className="profile-actions">
                  {isActive ? (
                    <span className="profile-current">사용 중</span>
                  ) : (
                    <>
                      <button className="btn small" onClick={() => void switchProfile(p.id).catch((e) => onError(String(e)))}>
                        전환
                      </button>
                      <button
                        className="btn small ghost"
                        onClick={async () => {
                          const ok = await dialogs.confirm({
                            title: "프로필 삭제",
                            message: `"${p.label || p.email || "이름 없는 프로필"}" 프로필과 그 프로필의 환경설정·탭 목록을 삭제합니다. 저장소와 git 설정은 그대로입니다.`,
                            confirmLabel: "삭제",
                          });
                          if (ok) removeProfile(p.id);
                        }}
                      >
                        삭제
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="profile-add">
          <button className="btn small" title="지금 프로필의 환경설정을 복사해 새 프로필을 만듭니다. 탭은 비어 있습니다." onClick={() => addProfile()}>
            + 프로필 추가
          </button>
        </div>
        <h3 className="pref-sub">이 저장소에만 적용 {repoName ? `(${repoName})` : ""}</h3>
        {activeRepo ? (
          <>
            <Field label="작성자 이름" help="비워 두면 전역 값을 사용합니다.">
              <CommitInput value={l("user.name")} placeholder={g("user.name")} onCommit={(v) => setGit("local", "user.name", v || null)} />
            </Field>
            <Field label="작성자 이메일" help="회사·개인 저장소마다 이메일을 다르게 쓸 때 유용합니다.">
              <CommitInput value={l("user.email")} placeholder={g("user.email")} onCommit={(v) => setGit("local", "user.email", v || null)} />
            </Field>
          </>
        ) : (
          <p className="pref-help">저장소 탭을 연 상태에서 설정할 수 있습니다.</p>
        )}
      </>
    ),
    ssh: (
      <>
        <Field label="로컬 SSH agent 사용" help="켜면 ssh-agent와 ~/.ssh/config 설정을 그대로 사용합니다.">
          <Check checked={prefs.useSshAgent} onChange={set("useSshAgent")}>
            사용
          </Check>
        </Field>
        <Field label="SSH 개인키" help={prefs.useSshAgent ? "agent 사용 중에는 무시됩니다." : "fetch/pull/push 시 이 키만 사용합니다 (GIT_SSH_COMMAND)."}>
          <div className="row-inline">
            <button
              className="btn"
              disabled={prefs.useSshAgent}
              onClick={async () => {
                const f = await pickFile("SSH 개인키 선택");
                if (f) update({ sshPrivateKey: f, sshKeys: withKey(f) });
              }}
            >
              찾아보기
            </button>
            <span className="mono small path-text">{prefs.sshPrivateKey || "선택 안 됨"}</span>
            {prefs.sshPrivateKey && (
              <button className="btn small" onClick={() => update({ sshPrivateKey: "" })}>
                지우기
              </button>
            )}
          </div>
        </Field>
        {prefs.sshPrivateKey && <PublicKey privateKey={prefs.sshPrivateKey} />}
        <ExistingKeys
          selected={prefs.sshPrivateKey}
          owned={ownedKeys}
          profileName={active?.label || active?.email || "현재"}
          account={active?.github ?? ""}
          onError={onError}
          onUse={(path) => update({ sshPrivateKey: path })}
          onAdd={(path) => update({ sshKeys: withKey(path) })}
          onRemove={(path) => update({ sshKeys: ownedKeys.filter((k) => k !== path), ...(prefs.sshPrivateKey === path ? { sshPrivateKey: "" } : {}) })}
        />
        <GenerateKey
          defaultComment={g("user.email")}
          account={active?.github ?? ""}
          defaultName={`id_ed25519_${keySlug(active?.github || active?.email.split("@")[0] || "")}`}
          onGenerated={(path) => update({ sshPrivateKey: path, sshKeys: withKey(path) })}
          onUse={() => update({ useSshAgent: false })}
          agentOn={prefs.useSshAgent}
          onError={onError}
        />
      </>
    ),
    ui: (
      <>
        <Field label="테마">
          <select className="input" value={prefs.theme} onChange={(e) => update({ theme: e.target.value as Prefs["theme"] })}>
            <option value="dark">다크</option>
            <option value="light">라이트</option>
            <option value="system">시스템 설정 따르기</option>
          </select>
        </Field>
        <Field label="화면 배율" help="⌘+ 확대 · ⌘- 축소 · ⌘0 실제 크기. 글자와 아이콘이 함께 커집니다.">
          <select className="input" value={prefs.zoom} onChange={(e) => update({ zoom: Number(e.target.value) })}>
            {ZOOM_LEVELS.map((z) => (
              <option key={z} value={z}>
                {Math.round(z * 100)}%
              </option>
            ))}
          </select>
        </Field>
        <Field label="툴바 아이콘 라벨">
          <Check checked={prefs.showToolbarLabels} onChange={set("showToolbarLabels")}>
            표시
          </Check>
        </Field>
        <Field label="날짜 표시">
          <Check checked={prefs.relativeDates} onChange={set("relativeDates")}>
            상대 시간 (예: 3시간 전)
          </Check>
        </Field>
        <Field
          label="작성자 구분"
          help="커밋 작성자 이메일이 이 저장소의 user.email과 같으면 내 커밋으로 표시합니다. 작성자마다 고유 색이 붙습니다."
        >
          <Check checked={prefs.graphAvatars} onChange={set("graphAvatars")}>
            그래프 노드에 작성자 이니셜 표시
          </Check>
          <Check checked={prefs.dimOthers} onChange={set("dimOthers")}>
            동료 커밋 흐리게 (내 커밋만 강조)
          </Check>
        </Field>
        <Field label="그래프 컬럼">
          <div className="check-grid">
            {(
              [
                ["refs", "브랜치 / 태그"],
                ["graph", "그래프"],
                ["message", "커밋 메시지"],
                ["author", "작성자"],
                ["date", "날짜"],
                ["sha", "SHA"],
              ] as const
            ).map(([k, label]) => (
              <Check key={k} checked={prefs.columns[k]} onChange={(v) => update({ columns: { ...prefs.columns, [k]: v } })}>
                {label}
              </Check>
            ))}
          </div>
          <button className="btn small" onClick={() => update({ columns: DEFAULT_PREFS.columns, layout: DEFAULT_PREFS.layout })}>
            기본 컬럼·너비로 되돌리기
          </button>
        </Field>
      </>
    ),
    commit: (
      <>
        <Field label="커밋 템플릿" help="첫 줄은 요약, 나머지는 설명 칸에 채워집니다.">
          <textarea className="input mono" rows={5} value={prefs.commitTemplate} onChange={(e) => update({ commitTemplate: e.target.value })} placeholder={"feat: \n\nRefs "} />
          <Check checked={prefs.useCommitTemplate} onChange={set("useCommitTemplate")}>
            커밋 메시지에 템플릿 적용
          </Check>
        </Field>
        <Field label="커밋 후 Push">
          <Check checked={prefs.pushAfterCommit} onChange={set("pushAfterCommit")}>
            커밋할 때마다 push
          </Check>
        </Field>
        <Field label="Git hook" help="pre-commit, commit-msg hook을 건너뜁니다 (--no-verify).">
          <Check checked={prefs.skipHooks} onChange={set("skipHooks")}>
            커밋 시 hook 건너뛰기
          </Check>
        </Field>
        <Field label="주석 줄" help="'#'으로 시작하는 줄을 커밋 메시지에서 지웁니다.">
          <Check checked={prefs.stripComments} onChange={set("stripComments")}>
            커밋 메시지에서 주석 제거
          </Check>
        </Field>
      </>
    ),
    signing: (
      <>
        <Field label="기본 커밋 서명" help="전역 git config commit.gpgsign">
          <Check checked={bool(g("commit.gpgsign"))} onChange={(v) => setGit("global", "commit.gpgsign", v ? "true" : null)}>
            모든 커밋 서명
          </Check>
        </Field>
        <Field label="기본 태그 서명" help="전역 git config tag.gpgSign">
          <Check checked={bool(g("tag.gpgsign"))} onChange={(v) => setGit("global", "tag.gpgsign", v ? "true" : null)}>
            모든 태그 서명
          </Check>
        </Field>
        <Field label="서명 형식">
          <select className="input" value={g("gpg.format") || "openpgp"} onChange={(e) => setGit("global", "gpg.format", e.target.value === "openpgp" ? null : e.target.value)}>
            <option value="openpgp">OpenPGP (GPG)</option>
            <option value="ssh">SSH</option>
            <option value="x509">X.509</option>
          </select>
        </Field>
        <Field label="서명 키" help={g("gpg.format") === "ssh" ? "SSH 공개키 파일 경로 또는 key:: 형식" : "GPG 키 ID (gpg --list-secret-keys --keyid-format=long)"}>
          <div className="row-inline grow">
            <CommitInput value={g("user.signingkey")} onCommit={(v) => setGit("global", "user.signingkey", v || null)} mono />
            {g("gpg.format") === "ssh" && (
              <button
                className="btn"
                onClick={async () => {
                  const f = await pickFile("SSH 공개키 선택");
                  if (f) await setGit("global", "user.signingkey", f);
                }}
              >
                찾아보기
              </button>
            )}
          </div>
        </Field>
      </>
    ),
    editor: (
      <>
        <Field label="글꼴 크기">
          <NumberInput value={prefs.diffFontSize} min={9} max={24} onChange={set("diffFontSize")} />
        </Field>
        <Field label="탭 크기">
          <NumberInput value={prefs.tabSize} min={1} max={8} onChange={set("tabSize")} />
        </Field>
        <Field label="줄 바꿈">
          <Check checked={prefs.wordWrap} onChange={set("wordWrap")}>
            긴 줄 자동 줄 바꿈
          </Check>
        </Field>
        <Field label="줄 번호">
          <Check checked={prefs.showLineNumbers} onChange={set("showLineNumbers")}>
            표시
          </Check>
        </Field>
      </>
    ),
    tools: (
      <>
        <Field label="외부 에디터 명령" help="저장소 경로가 인자로 붙습니다. 예: code, cursor, idea, subl">
          <CommitInput value={prefs.editorCommand} placeholder="code" onCommit={(v) => update({ editorCommand: v })} mono />
        </Field>
        <Field label="외부 터미널 앱" help="macOS 앱 이름. 예: Terminal, iTerm, Warp, Ghostty">
          <CommitInput value={prefs.terminalApp} placeholder="Terminal" onCommit={(v) => update({ terminalApp: v })} />
        </Field>
        <Field label="외부 Diff 도구" help="git difftool로 실행합니다. 비워 두면 git config의 diff.tool을 따릅니다.">
          <ToolSelect value={prefs.diffTool} onChange={(v) => update({ diffTool: v })} configured={g("diff.tool") || l("diff.tool")} />
        </Field>
        <Field label="외부 Merge 도구" help="충돌 파일에서 실행합니다 (git mergetool). 도구에서 저장하고 닫으면 해결로 표시됩니다.">
          <ToolSelect value={prefs.mergeTool} onChange={(v) => update({ mergeTool: v })} configured={g("merge.tool") || l("merge.tool")} />
        </Field>
      </>
    ),
  };

  return (
    <div className="prefs" role="dialog" aria-label="환경설정">
      <aside className="prefs-nav">
        <button className="btn ghost prefs-exit" onClick={onClose}>
          ← 환경설정 닫기 (Esc)
        </button>
        {SECTIONS.map((s) => (
          <button key={s.id} className={`prefs-nav-item${section === s.id ? " active" : ""}`} onClick={() => setSection(s.id)}>
            {s.label}
          </button>
        ))}
      </aside>
      <main className="prefs-body">
        <h2>{SECTIONS.find((s) => s.id === section)?.label}</h2>
        {body[section]}
        {saved && <div className="saved-pill">{saved}</div>}
      </main>
    </div>
  );
}
