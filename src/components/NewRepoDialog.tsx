import { Fragment, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type RemoteRepo } from "../api";

const REPOS_KEY = "gitcrab.githubRepos";
const MAX_OPTIONS = 60;

/** The account's GitHub repositories: shown from cache at once, refreshed in the background. */
function useGithubRepos(enabled: boolean) {
  const [repos, setRepos] = useState<RemoteRepo[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(REPOS_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  const [state, setState] = useState<"loading" | "ready" | string>("loading");
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    api
      .githubRepos()
      .then((list) => {
        if (stale) return;
        setRepos(list);
        setState("ready");
        localStorage.setItem(REPOS_KEY, JSON.stringify(list));
      })
      .catch((e) => !stale && setState(String(e).replace(/^Error: /, "")));
    return () => {
      stale = true;
    };
  }, [enabled]);
  return { repos, state };
}

/** Repositories whose "owner/name" contains every typed term; typing a URL turns the list off. */
export function filterRepos(repos: RemoteRepo[], query: string): RemoteRepo[] {
  const q = query.trim().toLowerCase();
  if (/[:@]|^https?/.test(q)) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  return repos.filter((r) => {
    const full = `${r.owner}/${r.name}`.toLowerCase();
    return terms.every((t) => full.includes(t));
  });
}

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
  const [listOpen, setListOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const github = useGithubRepos(mode === "clone");
  const options = listOpen ? filterRepos(github.repos, url) : [];
  const shown = options.slice(0, MAX_OPTIONS);
  const pick = (r: RemoteRepo) => {
    setUrl(r.url);
    setListOpen(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !document.querySelector(".repo-options")) {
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
          <div className="newrepo-field">
            <label htmlFor="newrepo-url">저장소 (GitHub에서 검색하거나 URL 입력)</label>
            <div className="repo-combo">
              <input
                id="newrepo-url"
                className="input mono"
                autoFocus
                role="combobox"
                aria-expanded={shown.length > 0}
                aria-controls="newrepo-options"
                autoComplete="off"
                spellCheck={false}
                placeholder="저장소 이름 검색 · git@github.com:org/repo.git · https://…"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setListOpen(true);
                  setCursor(0);
                }}
                onFocus={() => setListOpen(true)}
                onBlur={() => setListOpen(false)}
                onKeyDown={(e) => {
                  if (shown.length === 0) return;
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setCursor((c) => (c + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    pick(shown[Math.min(cursor, shown.length - 1)]);
                  } else if (e.key === "Escape") {
                    e.stopPropagation();
                    setListOpen(false);
                  }
                }}
                disabled={busy}
              />
              {shown.length > 0 && (
                <ul id="newrepo-options" className="repo-options" role="listbox">
                  {shown.map((r, i) => (
                    <Fragment key={`${r.owner}/${r.name}`}>
                      {(i === 0 || shown[i - 1].owner !== r.owner) && <li className="repo-owner">{r.owner}</li>}
                      <li
                        role="option"
                        aria-selected={i === cursor}
                        className={`repo-option${i === cursor ? " on" : ""}${r.archived ? " archived" : ""}`}
                        ref={i === cursor ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                        // mousedown: pick before the input's blur closes the list.
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pick(r);
                        }}
                        onMouseEnter={() => setCursor(i)}
                      >
                        <span className="repo-vis" title={r.private ? "비공개" : "공개"}>
                          {r.private ? "🔒" : "○"}
                        </span>
                        <span className="repo-name">{r.name}</span>
                        {r.archived && <span className="dim small">보관됨</span>}
                      </li>
                    </Fragment>
                  ))}
                  {options.length > shown.length && <li className="repo-more">외 {(options.length - shown.length).toLocaleString()}개 — 이름을 더 입력해 좁히세요</li>}
                </ul>
              )}
            </div>
            <span className="repo-status">
              {github.state === "loading"
                ? github.repos.length
                  ? `GitHub 저장소 ${github.repos.length.toLocaleString()}개 (목록 새로 고치는 중…)`
                  : "GitHub 저장소 목록 불러오는 중…"
                : github.state === "ready"
                  ? `GitHub 저장소 ${github.repos.length.toLocaleString()}개에서 검색`
                  : `GitHub 목록을 불러오지 못했습니다 (${github.state}). URL은 직접 입력할 수 있습니다.`}
            </span>
          </div>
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
