import { useMemo, useRef, useState } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { clsx } from "clsx";
import { open } from "@tauri-apps/plugin-dialog";
import { useQuery } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { api, type RemoteRepo } from "../api";
import { profileKey, useProfiles } from "../profiles";
import { t } from "../i18n";
import { errorText } from "../errors";
import { ReposCacheSchema } from "../schemas";
import { visibleRange } from "../virtual";
import { useAct } from "./github/useAct";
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
  const initialData = useMemo(() => {
    try {
      const saved = ReposCacheSchema.safeParse(JSON.parse(localStorage.getItem(REPOS_KEY) ?? "null"));
      // A list fetched for another account must not show under this one.
      if (saved.success && saved.data.account === account) return saved.data;
    } catch {
      /* fall through */
    }
    return undefined;
  }, [account]);
  const q = useQuery({
    queryKey: ["githubRepos", account],
    queryFn: async () => {
      const next = { ...(await api.githubRepos(account)), account };
      localStorage.setItem(REPOS_KEY, JSON.stringify(next));
      return next;
    },
    initialData,
    enabled,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const state = q.isFetching ? "loading" : q.error ? errorText(q.error) : "ready";
  return { repos: q.data?.repos ?? [], login: q.data?.login || account || "", state };
}

/** Repositories whose "owner/name" contains every typed term; typing a URL turns the list off. */
export function filterRepos(repos: RemoteRepo[], query: string): RemoteRepo[] {
  const q = query.trim().toLowerCase();
  if (/[:@]|^https?/.test(q)) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  return repos.filter((r) => {
    const full = `${r.owner}/${r.name}`.toLowerCase();
    return terms.every((term) => full.includes(term));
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
  const clone = mode === "clone";
  const { run, busy, error, reset } = useAct<string>({ onSuccess: onDone, keepBusyOnSuccess: true });
  const [listOpen, setListOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  // Clone sources, as in GitKraken: a pasted URL, or a repository picked from GitHub.com.
  const [source, setSource] = useState<"url" | "github">("url");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<RemoteRepo | null>(null);
  // A picked GitHub repository supplies the URL, so the schema follows the source tab.
  const schema = useMemo(
    () =>
      z.object({ parent: z.string().trim().min(1), url: z.string(), name: z.string(), shallow: z.boolean(), branch: z.string(), readme: z.boolean() }).superRefine((v, ctx) => {
        const url = source === "github" ? (picked?.url ?? "") : v.url;
        const folder = clone ? v.name.trim() || cloneFolderName(url) : v.name.trim();
        if (!folder) ctx.addIssue({ code: "custom", path: ["name"], message: "required" });
        if (clone && !url.trim()) ctx.addIssue({ code: "custom", path: ["url"], message: "required" });
      }),
    [clone, source, picked],
  );
  const { register, handleSubmit, control, setValue } = useForm({
    mode: "onChange",
    resolver: zodResolver(schema),
    defaultValues: { parent: localStorage.getItem(PARENT_KEY) || defaultParent, url: "", name: "", shallow: false, branch: "main", readme: true },
  });
  const [parent, url, name] = useWatch({ control, name: ["parent", "url", "name"] });
  const github = useGithubRepos(mode === "clone" && source === "github");
  const account = github.login;
  const total = github.repos.length.toLocaleString();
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
  const { start, end } = visibleRange(scrollTop, LIST_HEIGHT, rows.length, OPTION_HEIGHT, OPTION_OVERSCAN, 1);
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
  // The listbox unmounts when closed, so the scroll offset has to reset with it or the
  // reopened list renders a window far below its own scrollTop of 0.
  const closeList = () => {
    setListOpen(false);
    setScrollTop(0);
  };
  const pick = (r: RemoteRepo) => {
    setPicked(r);
    setQuery(`${r.owner}/${r.name}`);
    closeList();
  };

  const folder = clone ? name.trim() || cloneFolderName(cloneUrl) : name.trim();
  // Synchronous gate: the resolver's isValid settles a render later and would flicker the button.
  const ready = !!parent.trim() && !!folder && (!clone || !!cloneUrl.trim()) && !busy;

  const browse = async () => {
    const dir = await open({ directory: true, defaultPath: parent || undefined, title: clone ? t("newRepo.location.title.clone") : t("newRepo.location.title.create") });
    if (typeof dir === "string") setValue("parent", dir, { shouldValidate: true });
  };
  // The folder a running clone goes into: what a cancel names it by. The form cannot change meanwhile.
  const [cloning, setCloning] = useState<string | null>(null);
  const submit = handleSubmit((v) => {
    if (!ready) return;
    void run(async () => {
      if (clone) setCloning(v.parent);
      const path = clone ? await api.cloneRepo(cloneUrl.trim(), v.parent, v.name.trim() || null, v.shallow) : await api.initRepo(v.parent, folder, v.branch, v.readme);
      localStorage.setItem(PARENT_KEY, v.parent);
      return path;
    });
  });

  return (
    <Dialog open onClose={() => !busy && onCancel()} className="dialog-backdrop">
      <DialogPanel
        as="form"
        className="dialog newrepo-dialog"
        aria-label={clone ? t("newRepo.dialog.title.clone") : t("newRepo.dialog.title.create")}
        onSubmit={(e) => void submit(e)}
      >
        <h3>{clone ? t("newRepo.dialog.title.clone") : t("newRepo.dialog.title.create")}</h3>
        {clone && (
          <div className="clone-sources" role="tablist" aria-label={t("newRepo.source.aria.tabs")}>
            {(
              [
                ["url", t("newRepo.source.option.url")],
                ["github", "GitHub.com"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={source === id}
                className={clsx("clone-source", source === id && "on")}
                disabled={busy}
                onClick={() => {
                  setSource(id);
                  reset();
                }}
              >
                {id === "url" ? <RemoteIcon size={14} /> : <BranchIcon size={14} />}
                {label}
              </button>
            ))}
          </div>
        )}
        <label className="newrepo-field">
          <span>{clone ? t("newRepo.location.label.clone") : t("newRepo.location.label.create")}</span>
          <span className="newrepo-row">
            <input className="input mono" {...register("parent")} placeholder="/Users/…" disabled={busy} />
            <button type="button" className="btn" onClick={() => void browse()} disabled={busy}>
              {t("newRepo.location.action.browse")}
            </button>
          </span>
        </label>
        {clone &&
          (source === "url" ? (
            <label className="newrepo-field">
              <span>URL</span>
              <input className="input mono" data-autofocus autoComplete="off" spellCheck={false} placeholder={t("newRepo.url.placeholder")} {...register("url")} disabled={busy} />
            </label>
          ) : (
            <div className="newrepo-field">
              <label htmlFor="newrepo-url">{t("newRepo.github.label.repository")}</label>
              <div className="repo-combo">
                <input
                  id="newrepo-url"
                  className="input mono"
                  data-autofocus
                  role="combobox"
                  aria-expanded={options.length > 0}
                  aria-controls="newrepo-options"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t("newRepo.github.placeholder.search")}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPicked(null);
                    setListOpen(true);
                    setCursor(0);
                    setScrollTop(0);
                    if (listRef.current) listRef.current.scrollTop = 0;
                  }}
                  onFocus={() => setListOpen(true)}
                  onBlur={closeList}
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
                      // Headless UI's Escape listener lives on the window and skips prevented events.
                      e.preventDefault();
                      e.stopPropagation();
                      closeList();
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
                      {rows.slice(start, end).map((row, k) => {
                        const top = (start + k) * OPTION_HEIGHT;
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
                            className={clsx("repo-option", i === cursor && "on", r.archived && "archived")}
                            style={{ top }}
                            onMouseDown={() => pick(r)}
                            onMouseMove={() => i !== cursor && setCursor(i)}
                          >
                            <span className="repo-vis" title={r.private ? t("newRepo.github.tooltip.private") : t("newRepo.github.tooltip.public")}>
                              {r.private ? "🔒" : "○"}
                            </span>
                            <span className="repo-name">{r.name}</span>
                            {r.archived && <span className="dim small">{t("newRepo.github.status.archived")}</span>}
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
                    ? account
                      ? t("newRepo.github.status.refreshingAccount", { account, total })
                      : t("newRepo.github.status.refreshing", { total })
                    : t("newRepo.github.status.loading")
                  : github.state === "ready"
                    ? options.length && query.trim() && !picked
                      ? account
                        ? t("newRepo.github.status.matchedAccount", { account, total, matched: options.length.toLocaleString() })
                        : t("newRepo.github.status.matched", { total, matched: options.length.toLocaleString() })
                      : account
                        ? t("newRepo.github.status.countAccount", { account, total })
                        : t("newRepo.github.status.count", { total })
                    : t("newRepo.github.error.load", { reason: github.state })}
              </span>
            </div>
          ))}
        <label className="newrepo-field">
          <span>{clone ? t("newRepo.name.label.folder") : t("newRepo.name.label.repository")}</span>
          <input
            className="input mono"
            data-autofocus={!clone || undefined}
            {...register("name")}
            placeholder={clone ? cloneFolderName(cloneUrl) || t("newRepo.name.placeholder.auto") : "my-project"}
            disabled={busy}
          />
        </label>
        {!clone && (
          <label className="newrepo-field">
            <span>{t("newRepo.branch.label.default")}</span>
            <input className="input mono" {...register("branch")} placeholder="main" disabled={busy} />
          </label>
        )}
        {clone ? (
          <label className="check" title={t("newRepo.shallow.tooltip")}>
            <input type="checkbox" {...register("shallow")} disabled={busy} />
            {t("newRepo.shallow.label")}
          </label>
        ) : (
          <label className="check">
            <input type="checkbox" {...register("readme")} disabled={busy} />
            {t("newRepo.readme.label")}
          </label>
        )}
        {parent && folder && (
          <p className="newrepo-target dim small mono" title={`${parent.replace(/\/$/, "")}/${folder}`}>
            → {parent.replace(/\/$/, "")}/{folder}
          </p>
        )}
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (!busy) return onCancel();
              // The clone then fails as cancelled, and the dialog can be used again.
              if (cloning) void api.cancelClone(cloning).catch(() => {});
            }}
            disabled={busy && !clone}
          >
            {t("common.ui.action.cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={!ready}>
            {busy ? (clone ? t("newRepo.submit.status.cloning") : t("newRepo.submit.status.creating")) : clone ? "Clone" : t("newRepo.submit.action.create")}
          </button>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
