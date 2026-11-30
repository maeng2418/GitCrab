import { useCallback, useEffect, useState, type ReactNode } from "react";
import { IDENTITY_EVENT, newProfileId, type Profile } from "../profiles";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir, join } from "@tauri-apps/api/path";
import { api, type SshKey } from "../api";
import { DEFAULT_PREFS, ZOOM_LEVELS, usePrefs, type Prefs } from "../prefs";
import type { GitConfig } from "../types";
import { PULL_LABEL, type PullChoice } from "./Toolbar";

const SECTIONS = [
  { id: "general", label: "일반" },
  { id: "profile", label: "프로필 (작성자)" },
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
function ExistingKeys(p: { selected: string; refresh: string; onUse: (privatePath: string) => void }) {
  const [keys, setKeys] = useState<SshKey[] | null>(null);
  useEffect(() => {
    api.listSshKeys().then(setKeys).catch(() => setKeys([]));
  }, [p.refresh]);
  return (
    <Field label="기존 SSH 키" help="~/.ssh 폴더와 ~/.ssh/config의 IdentityFile에서 찾은 키 쌍입니다.">
      {keys === null ? (
        <span className="pref-help">찾는 중…</span>
      ) : keys.length === 0 ? (
        <span className="pref-help">찾은 키가 없습니다. 아래에서 새로 만들 수 있습니다.</span>
      ) : (
        <ul className="ssh-keys">
          {keys.map((k) => (
            <li key={k.privatePath} className="ssh-key">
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
              <div className="row-inline">
                <CopyButton text={k.publicKey} label="공개키 복사" />
                {k.privatePath === p.selected ? (
                  <span className="ssh-key-tag on">선택됨</span>
                ) : (
                  <button className="btn small" onClick={() => p.onUse(k.privatePath)}>
                    개인키로 선택
                  </button>
                )}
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
  onGenerated: (path: string) => void;
  onUse: () => void;
  onError: (msg: string) => void;
}) {
  const [kind, setKind] = useState<"ed25519" | "rsa">("ed25519");
  const [name, setName] = useState("id_ed25519_gitcrab");
  const [comment, setComment] = useState(p.defaultComment);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => setComment((c) => c || p.defaultComment), [p.defaultComment]);

  const generate = async () => {
    setBusy(true);
    try {
      const path = await join(await homeDir(), ".ssh", name.trim());
      await api.generateSshKey(path, kind, comment.trim(), passphrase);
      setDone(path);
      setPassphrase("");
      p.onGenerated(path);
    } catch (e) {
      p.onError(String(e));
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
        <h3 className="pref-sub">저장된 프로필</h3>
        <p className="pref-help">
          회사·개인처럼 작성자 정보를 여러 개 저장해 두고, 탭 줄 오른쪽의 프로필 버튼에서 저장소별로 또는 전역으로 바꿉니다. SSH 키를 지정하면 그
          프로필을 적용한 곳의 push/pull이 그 키를 씁니다.
        </p>
        <div className="profile-list">
          {prefs.profiles.map((p) => {
            const edit = (patch: Partial<Profile>) => update({ profiles: prefs.profiles.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) });
            return (
              <div key={p.id} className="profile-card">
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
                  <label>
                    <span>SSH 개인 키 (선택)</span>
                    <span className="profile-key">
                      <CommitInput value={p.sshKey} placeholder="비우면 기본 SSH 설정 사용" mono onCommit={(sshKey) => edit({ sshKey })} />
                      <button
                        className="btn small"
                        onClick={async () => {
                          const f = await pickFile("이 프로필의 SSH 개인 키");
                          if (f) edit({ sshKey: f });
                        }}
                      >
                        찾아보기
                      </button>
                    </span>
                  </label>
                </div>
                <button className="btn small ghost profile-remove" onClick={() => update({ profiles: prefs.profiles.filter((x) => x.id !== p.id) })}>
                  삭제
                </button>
              </div>
            );
          })}
          {prefs.profiles.length === 0 && <p className="pref-help">저장된 프로필이 없습니다.</p>}
        </div>
        <div className="profile-add">
          <button className="btn small" onClick={() => update({ profiles: [...prefs.profiles, { id: newProfileId(), label: "", name: "", email: "", sshKey: "" }] })}>
            + 빈 프로필 추가
          </button>
          <button
            className="btn small"
            disabled={!g("user.email") || prefs.profiles.some((p) => p.email.toLowerCase() === g("user.email").toLowerCase())}
            title="~/.gitconfig의 user.name / user.email로 프로필을 만듭니다"
            onClick={() => update({ profiles: [...prefs.profiles, { id: newProfileId(), label: "", name: g("user.name"), email: g("user.email"), sshKey: "" }] })}
          >
            + 현재 전역 설정으로 추가
          </button>
        </div>
        <h3 className="pref-sub">전역 (~/.gitconfig)</h3>
        <Field label="작성자 이름">
          <CommitInput value={g("user.name")} onCommit={(v) => setGit("global", "user.name", v || null)} />
        </Field>
        <Field label="작성자 이메일">
          <CommitInput value={g("user.email")} onCommit={(v) => setGit("global", "user.email", v || null)} />
        </Field>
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
                if (f) update({ sshPrivateKey: f });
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
        <ExistingKeys selected={prefs.sshPrivateKey} refresh={prefs.sshPrivateKey} onUse={(path) => update({ sshPrivateKey: path })} />
        <GenerateKey
          defaultComment={g("user.email")}
          onGenerated={(path) => update({ sshPrivateKey: path })}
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
