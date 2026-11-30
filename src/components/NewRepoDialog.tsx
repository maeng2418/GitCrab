import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, type RemoteRepo } from "../api";
import { profileKey, useProfiles } from "../profiles";
import { BranchIcon, RemoteIcon } from "./icons";

/** Cached per profile: each profile can list a different GitHub account. */
const REPOS_KEY = profileKey("gitcrab.githubRepos");
const OPTION_HEIGHT = 28;
const OPTION_OVERSCAN = 6;
/** Matches `.repo-options { max-height }`. */
const LIST_HEIGHT = 280;

/** The account's GitHub repositories: shown from cache at once, refreshed in the background. */
function useGithubRepos(enabled: boolean) {
  const { active } = useProfiles();
  const account = active?.github?.trim() || null;
  const [cache, setCache] = useState<{ login: string; account: string | null; repos: RemoteRepo[] }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(REPOS_KEY) ?? "null");
      // A list fetched for another account must not show under this one.
      if (saved && Array.isArray(saved.repos) && (saved.account ?? null) === account) return saved;
    } catch {
      /* fall through */
    }
    return { login: "", account, repos: [] };
  });
  const [state, setState] = useState<"loading" | "ready" | string>("loading");
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    api
      .githubRepos(account)
      .then((result) => {
        if (stale) return;
        const next = { ...result, account };
        setCache(next);
        setState("ready");
        localStorage.setItem(REPOS_KEY, JSON.stringify(next));
      })
      .catch((e) => !stale && setState(String(e).replace(/^Error: /, "")));
    return () => {
      stale = true;
    };
  }, [enabled, account]);
  return { repos: cache.repos, login: cache.login || account || "", state };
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
  // Clone sources, as in GitKraken: a pasted URL, or a repository picked from GitHub.com.
  const [source, setSource] = useState<"url" | "github">("url");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<RemoteRepo | null>(null);
  const github = useGithubRepos(mode === "clone" && source === "github");
  const who = github.login ? `GitHub ${github.login} 계정 ` : "GitHub ";
  const options = useMemo(() => (listOpen ? filterRepos(github.repos, picked ? "" : query) : []), [listOpen, github.repos, query, picked]);
  const cloneUrl = source === "github" ? (picked?.url ?? "") : url;
  // Virtual list: owner headings and repositories share one fixed row height.
  const rows = useMemo(() => {
    const out: ({ kind: "owner"; owner: string } | { kind: "repo"; repo: RemoteRepo; index: number })[] = [];
    options.forEach((repo, index) => {
      if (index === 0 || options[index - 1].owner !== repo.owner) out.push({ kind: "owner", owner: repo.owner });
      out.push({ kind: "repo", repo, index });
    });
    return out;
  }, [options]);
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const first = Math.max(0, Math.floor(scrollTop / OPTION_HEIGHT) - OPTION_OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + LIST_HEIGHT) / OPTION_HEIGHT) + OPTION_OVERSCAN);
  /** Moves the keyboard cursor and keeps its row inside the viewport. */
  const moveCursor = (to: number) => {
    setCursor(to);
    const el = listRef.current;
    const at = rows.findIndex((r) => r.kind === "repo" && r.index === to);
    if (!el || at < 0) return;
    // Keep the owner heading above the first repository of a group visible too.
    const top = (rows[at - 1]?.kind === "owner" ? at - 1 : at) * OPTION_HEIGHT;
    const bottom = (at + 1) * OPTION_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  };
  const pick = (r: RemoteRepo) => {
    setPicked(r);
    setQuery(`${r.owner}/${r.name}`);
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
  const folder = clone ? name.trim() || cloneFolderName(cloneUrl) : name.trim();
  const ready = !!parent && !!folder && (!clone || !!cloneUrl.trim()) && !busy;

  const browse = async () => {
    const dir = await open({ directory: true, defaultPath: parent || undefined, title: clone ? "Clone할 위치" : "저장소를 만들 위치" });
    if (typeof dir === "string") setParent(dir);
  };
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const path = clone ? await api.cloneRepo(cloneUrl.trim(), parent, name.trim() || null, shallow) : await api.initRepo(parent, folder, branch, readme);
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
          <div className="clone-sources" role="tablist" aria-label="Clone 방식">
            {(
              [
                ["url", "URL로 Clone"],
                ["github", "GitHub.com"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={source === id}
                className={`clone-source${source === id ? " on" : ""}`}
                disabled={busy}
                onClick={() => {
                  setSource(id);
                  setError(null);
                }}
              >
                {id === "url" ? <RemoteIcon size={14} /> : <BranchIcon size={14} />}
                {label}
              </button>
            ))}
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
        {clone &&
          (source === "url" ? (
            <label className="newrepo-field">
              <span>URL</span>
              <input
                className="input mono"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="git@github.com:org/repo.git 또는 https://…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={busy}
              />
            </label>
          ) : (
            <div className="newrepo-field">
              <label htmlFor="newrepo-url">Clone할 저장소</label>
              <div className="repo-combo">
                <input
                  id="newrepo-url"
                  className="input mono"
                  autoFocus
                  role="combobox"
                  aria-expanded={options.length > 0}
                  aria-controls="newrepo-options"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="저장소 이름 검색 (조직/이름)"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPicked(null);
                    setListOpen(true);
                    setCursor(0);
                    if (listRef.current) listRef.current.scrollTop = 0;
                  }}
                  onFocus={() => setListOpen(true)}
                  onBlur={() => setListOpen(false)}
                  onKeyDown={(e) => {
                    const n = options.length;
                    if (n === 0) return;
                    const page = Math.floor(LIST_HEIGHT / OPTION_HEIGHT) - 1;
                    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
                    if (step) {
                      e.preventDefault();
                      // Arrows wrap around; paging stops at the ends.
                      moveCursor(Math.abs(step) === 1 ? (cursor + step + n) % n : Math.min(n - 1, Math.max(0, cursor + step)));
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      pick(options[Math.min(cursor, n - 1)]);
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setListOpen(false);
                    }
                  }}
                  disabled={busy}
                />
                {rows.length > 0 && (
                  <div
                    id="newrepo-options"
                    className="repo-options"
                    role="listbox"
                    ref={listRef}
                    onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                    // mousedown must not blur the input (that would close the list), also on the scrollbar.
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <div style={{ height: rows.length * OPTION_HEIGHT, position: "relative" }}>
                      {rows.slice(first, last).map((row, k) => {
                        const top = (first + k) * OPTION_HEIGHT;
                        if (row.kind === "owner")
                          return (
                            <div key={`o:${row.owner}`} className="repo-owner" style={{ top }}>
                              {row.owner}
                            </div>
                          );
                        const { repo: r, index: i } = row;
                        return (
                          <div
                            key={`${r.owner}/${r.name}`}
                            role="option"
                            aria-selected={i === cursor}
                            className={`repo-option${i === cursor ? " on" : ""}${r.archived ? " archived" : ""}`}
                            style={{ top }}
                            onMouseDown={() => pick(r)}
                            onMouseMove={() => i !== cursor && setCursor(i)}
                          >
                            <span className="repo-vis" title={r.private ? "비공개" : "공개"}>
                              {r.private ? "🔒" : "○"}
                            </span>
                            <span className="repo-name">{r.name}</span>
                            {r.archived && <span className="dim small">보관됨</span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <span className="repo-status">
                {github.state === "loading"
                  ? github.repos.length
                    ? `${who}저장소 ${github.repos.length.toLocaleString()}개 (목록 새로 고치는 중…)`
                    : "GitHub 저장소 목록 불러오는 중…"
                  : github.state === "ready"
                    ? options.length && query.trim() && !picked
                      ? `${who}저장소 ${github.repos.length.toLocaleString()}개 중 ${options.length.toLocaleString()}개 일치`
                      : `${who}저장소 ${github.repos.length.toLocaleString()}개에서 검색`
                    : `GitHub 목록을 불러오지 못했습니다: ${github.state}`}
              </span>
            </div>
          ))}
        <label className="newrepo-field">
          <span>{clone ? "폴더 이름" : "저장소 이름"}</span>
          <input
            className="input mono"
            autoFocus={!clone}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={clone ? cloneFolderName(cloneUrl) || "저장소 이름에서 자동으로 정함" : "my-project"}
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
