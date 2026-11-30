import { useCallback, useEffect, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir, join } from "@tauri-apps/api/path";
import { api } from "../api";
import { DEFAULT_PREFS, usePrefs, type Prefs } from "../prefs";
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

interface Props {
  activeRepo: string | null;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function Preferences({ activeRepo, onClose, onError }: Props) {
  const { prefs, update } = usePrefs();
  const [section, setSection] = useState<SectionId>("general");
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
        <Field label="그래프 초기 커밋 수" help="100~50000. 값을 키우면 큰 저장소에서 느려질 수 있습니다.">
          <NumberInput value={prefs.graphCommitLimit} min={100} max={50000} onChange={set("graphCommitLimit")} />
        </Field>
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
        {prefs.sshPrivateKey && (
          <Field label="SSH 공개키">
            <div className="row-inline">
              <span className="mono small path-text">{prefs.sshPrivateKey}.pub</span>
              <button className="btn small" onClick={() => void navigator.clipboard.writeText(`${prefs.sshPrivateKey}.pub`)}>
                경로 복사
              </button>
            </div>
          </Field>
        )}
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
