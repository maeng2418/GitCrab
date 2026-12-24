import { useContext, useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import { invoke } from "@tauri-apps/api/core";
import { github, runState, RUN_LABEL, type Gh, type GhIssue, type GhRun } from "../../github";
import { ChevronDown, ChevronRight, CloseIcon, PlusIcon } from "../icons";
import { ago, ColumnResizer, GhActive, GhClose, GhRepo, PanelToggle, GH_EVENT, GH_REFRESH, LabelChip, Loading, useGhBus, useLoad } from "./shared";
import { DEFAULT_PREFS, usePrefs } from "../../prefs";
import { Resizer } from "../Resizer";
import { useEvent } from "../../useEvent";
import { t } from "../../i18n";
import { errorText } from "../../errors";
import { NewPull } from "./pull/NewPull";
import { PullDetail } from "./PullRequestView";
import { IssueDetail, NewIssue } from "./IssueView";
import { DispatchDialog, RunDetail, RunRow } from "./ActionsView";

export type GhKind = "pulls" | "issues" | "actions";
/** Which GitHub screen is open; `id` is a pull request, issue or run, or "new" for a create form. */
export interface GhRoute {
  kind: GhKind;
  id?: number | "new";
}

/** Fired after something changed on GitHub so counts elsewhere refresh. */
const changed = () => window.dispatchEvent(new Event(GH_EVENT));

const TITLE: Record<GhKind, string> = { pulls: "Pull Requests", issues: "Issues", actions: "Actions" };

interface Props {
  gh: Gh;
  route: GhRoute;
  onRoute: (route: GhRoute | null) => void;
  /** Checked-out branch: default head of a new pull request and ref of a workflow run. */
  branch: string | null;
  localBranches: string[];
  onCheckout: (branch: string) => void;
  onError: (message: string) => void;
}

function IssueRow({ item, selected, onClick }: { item: GhIssue; selected: boolean; onClick: () => void }) {
  return (
    <li>
      <button className={clsx("gh-row", selected && "on")} onClick={onClick}>
        <span className={clsx("gh-state-dot", item.state, item.draft && "draft")} aria-hidden />
        <span className="gh-row-main">
          <span className="gh-row-title">{item.title}</span>
          <span className="gh-row-meta dim small">
            #{item.number} · {item.user?.login ?? "ghost"} · {ago(item.updated_at)}
            {item.draft && " · Draft"}
            {item.labels.slice(0, 3).map((l) => (
              <LabelChip key={l.name} label={l} />
            ))}
          </span>
        </span>
        {item.comments > 0 && <span className="gh-row-end dim small">{t("github.list.status.commentCount", { n: item.comments })}</span>}
      </button>
    </li>
  );
}

/** Pull requests, issues and Actions of the repository: a list on the left, the chosen item on the right. */
export function GithubPanel(props: Props) {
  // The provider must wrap the component that calls useLoad, not just its output: the query keys
  // read the repo from context, and a null repo would key every tab's lists into one shared entry
  // that no refresh or mutation event ever reaches.
  return (
    <GhRepo.Provider value={props.gh}>
      <GithubPanelBody {...props} />
    </GhRepo.Provider>
  );
}

function GithubPanelBody({ gh, route, onRoute, branch, localBranches, onCheckout, onError }: Props) {
  const active = useContext(GhActive);
  const { prefs } = usePrefs();
  // With nothing selected the list is the only way forward, so it always shows.
  const listOpen = prefs.ghPanels.list || route.id === undefined;
  const api = useMemo(() => github(gh), [gh]);
  useGhBus(gh);
  const [state, setState] = useState<"open" | "closed">("open");
  const [query, setQuery] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const me = useLoad(() => api.viewer(), ["viewer"]);
  const kind = route.kind;

  const pulls = useLoad(() => api.pulls(state), ["pulls", state], { enabled: kind === "pulls" });
  const issues = useLoad(() => api.issues(state).then((list) => list.filter((i) => !i.pull_request)), ["issues", state], { enabled: kind === "issues" });
  // Runs change on their own: re-read often while one is going, otherwise once a minute.
  const runsQ = useLoad(() => api.runs(), ["runs"], {
    enabled: kind === "actions",
    refetchInterval: (q) => ((q.state.data as { workflow_runs: GhRun[] } | null)?.workflow_runs.some((r) => r.status !== "completed") ? 8000 : 60000),
  });
  const runs = { ...runsQ, data: runsQ.data?.workflow_runs ?? null };
  const list = kind === "pulls" ? pulls : kind === "issues" ? issues : runs;
  // The same query key as the nav's summary: react-query shares one cache entry, so the counts
  // for "showing X of N" cost no extra request.
  const summary = useLoad(() => api.summary(), ["summary"], { refetchInterval: 60000, refetchIntervalInBackground: false });
  const shown = list.data?.length ?? 0;
  const total = kind === "pulls" ? summary.data?.pullCount : kind === "issues" ? summary.data?.issueCount : runsQ.data?.total_count;

  const close = useEvent(() => onRoute(null));
  const refresh = () => {
    list.reload();
    changed();
  };
  // Coming back from the browser: whatever was changed there should show without a click.
  // Only the active tab broadcasts: with several tabs mounted, one focus event would
  // otherwise trigger a refresh round per tab.
  useEffect(() => {
    if (!active) return;
    let last = 0;
    const onFocus = () => {
      if (Date.now() - last < 5000) return;
      last = Date.now();
      window.dispatchEvent(new Event(GH_REFRESH));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active]);
  const openUrl = (url: string) => void invoke("open_url", { url }).catch((e) => onError(errorText(e)));
  const q = query.trim().toLowerCase();
  const match = (text: string, n: number) => !q || text.toLowerCase().includes(q) || `#${n}`.includes(q);
  const login = me.data?.login ?? "";
  const detail = { api, me: login, onChanged: refresh, onOpenUrl: openUrl, onError };

  return (
    <GhClose.Provider value={close}>
      <div className="gh-view" style={{ ["--gh-list-w" as string]: `${prefs.layout.ghList}px`, ["--gh-side-w" as string]: `${prefs.layout.ghSide}px` }}>
        {listOpen && (
          <div className="gh-list">
            <div className="gh-list-head">
              <div className="gh-list-title">
                {route.id !== undefined && <PanelToggle which="list" only="open" />}
                <h1>{TITLE[kind]}</h1>
                <span className="dim small">
                  {gh.owner}/{gh.name}
                </span>
                {me.data && (
                  <span className="dim small" title={t("github.list.tooltip.actingAs")}>
                    @{me.data.login}
                  </span>
                )}
                <span className="spacer" />
                <button className="btn primary small" onClick={() => (kind === "actions" ? setDispatching(true) : onRoute({ kind, id: "new" }))}>
                  <PlusIcon size={13} />{" "}
                  {kind === "pulls" ? t("github.list.action.newPull") : kind === "issues" ? t("github.list.action.newIssue") : t("github.list.action.runWorkflow")}
                </button>
                <button className="icon-btn" aria-label={t("github.closeToGraph.aria")} title={t("github.closeToGraph.tooltip")} onClick={() => onRoute(null)}>
                  <CloseIcon size={14} />
                </button>
              </div>
              {kind !== "actions" && (
                <div className="gh-filters">
                  <input
                    className="input small-input"
                    placeholder={t("github.list.placeholder.search")}
                    aria-label={t("github.list.aria.search")}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button className={clsx("gh-chip", state === "open" && "on")} aria-pressed={state === "open"} onClick={() => setState("open")}>
                    Open
                  </button>
                  <button className={clsx("gh-chip", state === "closed" && "on")} aria-pressed={state === "closed"} onClick={() => setState("closed")}>
                    Closed
                  </button>
                </div>
              )}
            </div>
            {list.data && total != null && shown < total && <div className="gh-list-note dim small">{t("github.list.status.showingOf", { shown, total })}</div>}
            {(list.rateLimited || summary.rateLimited) && (
              <div className="gh-list-note dim small" role="status">
                {t("github.list.status.ratePaused")}
              </div>
            )}
            <ul className="gh-rows gh-list-rows">
              {!list.data && (
                <li>
                  <Loading error={list.error} loading="github.list.status.loading" failed="github.list.error.load" />
                </li>
              )}
              {kind === "pulls" &&
                pulls.data
                  ?.filter((p) => match(p.title, p.number))
                  .map((p) => <IssueRow key={p.number} item={p} selected={route.id === p.number} onClick={() => onRoute({ kind, id: p.number })} />)}
              {kind === "issues" &&
                issues.data
                  ?.filter((i) => match(i.title, i.number))
                  .map((i) => <IssueRow key={i.number} item={i} selected={route.id === i.number} onClick={() => onRoute({ kind, id: i.number })} />)}
              {kind === "actions" && runs.data?.map((r) => <RunRow key={r.id} run={r} selected={route.id === r.id} onClick={() => onRoute({ kind, id: r.id })} />)}
              {list.data?.length === 0 && (
                <li className="gh-empty dim">
                  {kind === "actions" ? t("github.list.empty.runs") : state === "open" ? t("github.list.empty.open") : t("github.list.empty.closed")}
                </li>
              )}
            </ul>
          </div>
        )}
        {listOpen && <ColumnResizer which="ghList" />}

        {route.id === undefined ? (
          <div className="gh-detail gh-placeholder dim">{t("github.detail.empty")}</div>
        ) : route.id === "new" ? (
          kind === "pulls" ? (
            <NewPull api={api} head={branch} branches={localBranches} onCancel={() => onRoute({ kind })} onCreated={(n) => (refresh(), onRoute({ kind, id: n }))} />
          ) : (
            <NewIssue api={api} onCancel={() => onRoute({ kind })} onCreated={(n) => (refresh(), onRoute({ kind, id: n }))} />
          )
        ) : kind === "pulls" ? (
          <PullDetail key={route.id} number={route.id} onCheckout={onCheckout} {...detail} />
        ) : kind === "issues" ? (
          <IssueDetail key={route.id} number={route.id} {...detail} />
        ) : (
          <RunDetail key={route.id} api={api} id={route.id} onChanged={refresh} onOpenUrl={openUrl} onError={onError} />
        )}

        {dispatching && (
          <DispatchDialog
            api={api}
            defaultRef={branch ?? ""}
            onCancel={() => setDispatching(false)}
            onDone={() => {
              setDispatching(false);
              // The new run takes a moment to appear in the list.
              window.setTimeout(refresh, 2500);
            }}
          />
        )}
      </div>
    </GhClose.Provider>
  );
}

/** Left-panel block: open pull requests, issue count and running workflows, each opening its screen. */
export function GithubNav(props: { gh: Gh; route: GhRoute | null; onRoute: (route: GhRoute) => void }) {
  return (
    <GhRepo.Provider value={props.gh}>
      <GithubNavBody {...props} />
    </GhRepo.Provider>
  );
}

function GithubNavBody({ gh, route, onRoute }: { gh: Gh; route: GhRoute | null; onRoute: (route: GhRoute) => void }) {
  const api = useMemo(() => github(gh), [gh]);
  useGhBus(gh);
  const summary = useLoad(() => api.summary(), ["summary"], { refetchInterval: 60000, refetchIntervalInBackground: false });

  const { prefs, update } = usePrefs();
  const folded = prefs.ghNavCollapsed;
  // With every section folded the zone is just its headers; a set height would leave it half empty.
  const allFolded = folded.pulls && folded.issues && folded.actions;
  const section = (kind: GhKind, label: string, count: React.ReactNode, rows: React.ReactNode, extra?: React.ReactNode) => (
    <section className="gh-nav-section">
      <div className="gh-nav-head">
        {/* Like the ref groups above: the header only folds the section; an item opens the screen. */}
        <button
          className="gh-nav-open"
          aria-expanded={!folded[kind]}
          title={folded[kind] ? t("github.nav.tooltip.unfold") : t("github.nav.tooltip.fold")}
          onClick={() => update({ ghNavCollapsed: { ...folded, [kind]: !folded[kind] } })}
        >
          <span className="gh-nav-fold" aria-hidden>
            {folded[kind] ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
          </span>
          <span className="gh-nav-label">{label}</span>
          <span className="gh-nav-count">{count}</span>
        </button>
        {extra}
      </div>
      {!folded[kind] && rows}
    </section>
  );
  const row = (kind: GhKind, id: number, title: string, meta: React.ReactNode, dot: React.ReactNode) => (
    <li key={id}>
      <button className={clsx("gh-nav-pull", route?.kind === kind && route.id === id && "on")} title={title} onClick={() => onRoute({ kind, id })}>
        {dot}
        <span className="gh-nav-pull-text">
          <span className="gh-row-title">{title}</span>
          <span className="dim">{meta}</span>
        </span>
      </button>
    </li>
  );
  const list = (rows: React.ReactNode[], empty: string) => (data ? rows.length ? <ul className="gh-nav-pulls">{rows}</ul> : <div className="gh-nav-empty dim">{empty}</div> : null);
  const data = summary.data;
  return (
    <>
      {/* The bar between the branch list and the GitHub zone; drag it to share the height. */}
      <Resizer
        axis="y"
        invert
        className="gh-nav-resizer"
        label={t("github.nav.label.resizer")}
        value={prefs.layout.ghNav}
        min={120}
        max={720}
        onChange={(ghNav) => update({ layout: { ...prefs.layout, ghNav } })}
        onReset={() => update({ layout: { ...prefs.layout, ghNav: DEFAULT_PREFS.layout.ghNav } })}
      />
      <div className="gh-nav" aria-label="GitHub" style={allFolded ? undefined : { height: prefs.layout.ghNav }}>
        <div className="gh-nav-title">
          <strong>GitHub</strong>
          <span className="dim" title={`${gh.owner}/${gh.name}`}>
            {gh.owner}/{gh.name}
          </span>
        </div>
        {section(
          "pulls",
          "PULL REQUESTS",
          data ? data.pullCount : "",
          list(
            (data?.pulls ?? []).map((p) =>
              row(
                "pulls",
                p.number,
                p.title,
                `#${p.number} · ${p.author?.login ?? "ghost"}${p.isDraft ? " · Draft" : ""}`,
                <span className={clsx("gh-state-dot open", p.isDraft && "draft")} aria-hidden />,
              ),
            ),
            t("github.nav.empty.pulls"),
          ),
          <button className="gh-nav-add" aria-label={t("github.nav.tooltip.newPull")} title={t("github.nav.tooltip.newPull")} onClick={() => onRoute({ kind: "pulls", id: "new" })}>
            <PlusIcon size={12} />
          </button>,
        )}
        {section(
          "issues",
          "ISSUES",
          data ? data.issueCount : "",
          list(
            (data?.issues ?? []).map((i) => row("issues", i.number, i.title, `#${i.number} · ${i.author?.login ?? "ghost"}`, <span className="gh-state-dot open" aria-hidden />)),
            t("github.nav.empty.issues"),
          ),
          <button
            className="gh-nav-add"
            aria-label={t("github.nav.tooltip.newIssue")}
            title={t("github.nav.tooltip.newIssue")}
            onClick={() => onRoute({ kind: "issues", id: "new" })}
          >
            <PlusIcon size={12} />
          </button>,
        )}
        {section(
          "actions",
          "ACTIONS",
          data ? data.running > 0 ? <span className="gh-run-text running">{t("github.nav.status.running", { n: data.running })}</span> : "" : "",
          list(
            (data?.runs ?? []).map((r) => {
              const s = runState(r.status, r.conclusion);
              return row("actions", r.id, r.display_title, `${r.name} · ${t(RUN_LABEL[s])}`, <span className={clsx("gh-nav-run", s)} aria-hidden />);
            }),
            t("github.nav.empty.runs"),
          ),
        )}
        {summary.error && !data && (
          <div className="gh-nav-error" title={summary.error}>
            {t("github.nav.error.load")}
          </div>
        )}
      </div>
    </>
  );
}
