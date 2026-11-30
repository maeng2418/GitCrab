import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";

const PARENT_KEY = "gitcrab.newRepoDir";

/** Folder name git picks for a clone URL ("…/stay-frontend.git" -> "stay-frontend"). */
export function cloneFolderName(url: string): string {
  const last = url.trim().replace(/\/+$/, "").split(/[/:]/).pop() ?? "";
  return last.replace(/\.git$/, "");
}

interface Props {
  mode: "clone" | "create";
  /** Where new repositories go when nothing was chosen before. */
  defaultParent: string;
  onCancel: () => void;
  onDone: (path: string) => void;
}

/** Clone a repository from a URL, or create an empty one, then open it. */
export function NewRepoDialog({ mode, defaultParent, onCancel, onDone }: Props) {
  const [parent, setParent] = useState(() => localStorage.getItem(PARENT_KEY) || defaultParent);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [shallow, setShallow] = useState(false);
  const [branch, setBranch] = useState("main");
  const [readme, setReadme] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel, busy]);

  const clone = mode === "clone";
  const folder = clone ? name.trim() || cloneFolderName(url) : name.trim();
  const ready = !!parent && !!folder && (!clone || !!url.trim()) && !busy;

  const browse = async () => {
    const dir = await open({ directory: true, defaultPath: parent || undefined, title: clone ? "Clone할 위치" : "저장소를 만들 위치" });
    if (typeof dir === "string") setParent(dir);
  };
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const path = clone ? await api.cloneRepo(url.trim(), parent, name.trim() || null, shallow) : await api.initRepo(parent, folder, branch, readme);
      localStorage.setItem(PARENT_KEY, parent);
      onDone(path);
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={busy ? undefined : onCancel}>
      <form
        className="dialog newrepo-dialog"
        role="dialog"
        aria-modal
        aria-label={clone ? "저장소 Clone" : "새 저장소 만들기"}
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h3>{clone ? "저장소 Clone" : "새 저장소 만들기"}</h3>
        {clone && (
          <label className="newrepo-field">
            <span>저장소 URL</span>
            <input
              className="input mono"
              autoFocus
              placeholder="git@github.com:org/repo.git 또는 https://…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={busy}
            />
          </label>
        )}
        <label className="newrepo-field">
          <span>{clone ? "Clone할 위치" : "만들 위치"}</span>
          <span className="newrepo-row">
            <input className="input mono" value={parent} onChange={(e) => setParent(e.target.value)} placeholder="/Users/…" disabled={busy} />
            <button type="button" className="btn" onClick={() => void browse()} disabled={busy}>
              찾아보기
            </button>
          </span>
        </label>
        <label className="newrepo-field">
          <span>{clone ? "폴더 이름" : "저장소 이름"}</span>
          <input
            className="input mono"
            autoFocus={!clone}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={clone ? cloneFolderName(url) || "URL에서 자동으로 정함" : "my-project"}
            disabled={busy}
          />
        </label>
        {!clone && (
          <label className="newrepo-field">
            <span>기본 브랜치</span>
            <input className="input mono" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" disabled={busy} />
          </label>
        )}
        {clone ? (
          <label className="check" title="최신 커밋 하나만 받습니다 (git clone --depth 1). 빠르지만 과거 기록이 없습니다.">
            <input type="checkbox" checked={shallow} onChange={(e) => setShallow(e.target.checked)} disabled={busy} />
            Shallow Clone (최신 커밋만)
          </label>
        ) : (
          <label className="check">
            <input type="checkbox" checked={readme} onChange={(e) => setReadme(e.target.checked)} disabled={busy} />
            README.md로 첫 커밋 만들기
          </label>
        )}
        {parent && folder && (
          <p className="newrepo-target dim small mono" title={`${parent.replace(/\/$/, "")}/${folder}`}>
            → {parent.replace(/\/$/, "")}/{folder}
          </p>
        )}
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={!ready}>
            {busy ? (clone ? "Clone 중…" : "만드는 중…") : clone ? "Clone" : "만들기"}
          </button>
        </div>
      </form>
    </div>
  );
}
