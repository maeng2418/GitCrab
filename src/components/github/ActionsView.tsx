import { useContext, useEffect, useState } from "react";
import { clsx } from "clsx";
import { useQuery } from "@tanstack/react-query";
import { dispatchInputs, duration, runState, RUN_LABEL, type GhJob, type GhRun, type GithubApi, type GhWorkflow } from "../../github";
import { t, tn, type Key } from "../../i18n";
import { useContextMenu } from "../ContextMenu";
import { ago, errorText, GhRepo, Loading, StatePill, useLoad, PanelToggle, CloseToGraph } from "./shared";
import { useAct } from "./useAct";

/** Events named in words; any other event (push, pull_request…) is shown by its own name. */
const EVENT_LABEL: Record<string, Key> = { workflow_dispatch: "actions.event.label.manual", schedule: "actions.event.label.schedule" };
const eventLabel = (event: string) => (EVENT_LABEL[event] ? t(EVENT_LABEL[event]) : event);
const MARK = { success: "✓", failure: "×", running: "●", waiting: "○", cancelled: "–", skipped: "–" } as const;

export function RunRow({ run, selected, onClick }: { run: GhRun; selected: boolean; onClick: () => void }) {
  const s = runState(run.status, run.conclusion);
  return (
    <li>
      <button className={clsx("gh-row", selected && "on")} onClick={onClick}>
        <span className={clsx("gh-run-dot", s)} aria-hidden>
          {MARK[s]}
        </span>
        <span className="gh-row-main">
          <span className="gh-row-title">{run.display_title}</span>
          <span className="dim small">
            {run.name} #{run.run_number} · <span className="mono">{run.head_branch ?? run.head_sha.slice(0, 7)}</span> · {eventLabel(run.event)}
          </span>
        </span>
        <span className="gh-row-end">
          <span className={clsx("gh-run-text", s)}>{t(RUN_LABEL[s])}</span>
          <span className="dim small">{ago(run.created_at)}</span>
        </span>
      </button>
    </li>
  );
}

export function RunDetail({
  api,
  id,
  onChanged,
  onOpenUrl,
  onError,
}: {
  api: GithubApi;
  id: number;
  onChanged: () => void;
  onOpenUrl: (url: string) => void;
  onError: (m: string) => void;
}) {
  const run = useLoad(() => api.run(id), ["run", id], {
    // GitHub pushes nothing: re-read while the run is still going.
    refetchInterval: (q) => {
      const d = q.state.data as GhRun | null;
      return d && d.status !== "completed" ? 5000 : false;
    },
  });
  const [jobId, setJobId] = useState<number | null>(null);
  const openMenu = useContextMenu();
  const active = run.data ? run.data.status !== "completed" : false;
  const jobs = useLoad(() => api.jobs(id).then((j) => j.jobs), ["jobs", id], { refetchInterval: active ? 5000 : false });

  // Tell the list when the run reaches its final state.
  useEffect(() => {
    if (run.data && !active) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const job: GhJob | null = jobs.data?.find((j) => j.id === jobId) ?? jobs.data?.find((j) => j.status === "in_progress") ?? jobs.data?.[0] ?? null;
  const jobDone = job?.status === "completed";
  const log = useLoad(() => api.jobLog(job!.id), ["log", job?.id], { enabled: !!(job && jobDone) });
  const { run: act } = useAct({ onError, onSuccess: () => (run.reload(), jobs.reload(), onChanged()) });

  if (!run.data) return <Loading error={run.error} loading="actions.run.status.loading" failed="actions.run.error.load" />;
  const r = run.data;
  const s = runState(r.status, r.conclusion);
  const steps = job?.steps ?? [];
  const done = steps.filter((x) => x.status === "completed").length;
  const tail = (log.data ?? "")
    .split("\n")
    .slice(-400)
    // Each line starts with an ISO timestamp the reader does not need.
    .map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ""));

  return (
    <div className="gh-detail">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <StatePill kind={s === "running" || s === "waiting" ? "running" : s === "success" ? "success" : s === "failure" ? "failure" : "neutral"}>{t(RUN_LABEL[s])}</StatePill>
          <h2>
            {r.display_title} <span className="dim">#{r.run_number}</span>
          </h2>
          {active ? (
            <button className="btn danger" onClick={() => act(() => api.cancelRun(id))}>
              {t("actions.run.action.cancel")}
            </button>
          ) : (
            <button
              className="btn"
              onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                openMenu({ clientX: b.left, clientY: b.bottom + 2 }, [
                  { label: t("actions.run.action.rerunAll"), onClick: () => act(() => api.rerun(id, false)) },
                  { label: t("actions.run.action.rerunFailed"), disabled: s !== "failure", onClick: () => act(() => api.rerun(id, true)) },
                ]);
              }}
            >
              {t("actions.run.action.rerun")}
            </button>
          )}
          <button className="btn" onClick={() => onOpenUrl(r.html_url)}>
            {t("actions.run.action.openInBrowser")}
          </button>
          <CloseToGraph />
        </div>
        <div className="dim small">
          <strong className="gh-strong">{r.actor.login}</strong> · {r.name} · {eventLabel(r.event)} · <span className="mono gh-ref">{r.head_branch ?? ""}</span> ·{" "}
          {tn("actions.run.label.commit", { sha: <span className="mono">{r.head_sha.slice(0, 7)}</span> })} ·{" "}
          {active
            ? `${t("actions.run.status.elapsed", { time: duration(r.run_started_at, null) })} · ${t("actions.run.status.autoRefresh")}`
            : duration(r.run_started_at, r.updated_at)}
        </div>
        {active && steps.length > 0 && (
          <div className="gh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label={t("actions.run.aria.progress")}>
            <div style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
          </div>
        )}
      </header>
      <div className="gh-detail-body">
        <div className="gh-jobs">
          <div className="gh-side-title">
            <span>JOBS</span>
          </div>
          {!jobs.data && <Loading error={jobs.error} loading="actions.jobs.status.loading" failed="actions.jobs.error.load" />}
          {jobs.data?.map((j) => {
            const js = runState(j.status, j.conclusion);
            return (
              <button key={j.id} className={clsx("gh-job", job?.id === j.id && "on")} onClick={() => setJobId(j.id)}>
                <span className={clsx("gh-run-text", js)} aria-hidden>
                  {MARK[js]}
                </span>
                <span className="gh-row-title">{j.name}</span>
                <span className="dim small">{js === "waiting" ? t("actions.run.status.waiting") : duration(j.started_at, j.completed_at)}</span>
              </button>
            );
          })}
        </div>
        <div className="gh-main">
          {job && (
            <>
              <div className="gh-steps-head">
                <strong>{job.name}</strong>
              </div>
              <ul className="gh-steps">
                {steps.map((st) => {
                  const ss = runState(st.status, st.conclusion);
                  return (
                    <li key={st.number} className={ss}>
                      <span className={clsx("gh-run-text", ss)} aria-hidden>
                        {MARK[ss]}
                      </span>
                      <span className="gh-row-title">{st.name}</span>
                      <span className="dim small">{ss === "waiting" ? "" : duration(st.started_at, st.completed_at)}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="gh-log mono" aria-label={t("actions.log.aria")}>
                {!jobDone ? (
                  <span className="dim">{t("actions.log.help.afterFinish")}</span>
                ) : log.error ? (
                  <span className="gh-error">{t("actions.log.error.load", { error: log.error })}</span>
                ) : log.data === null ? (
                  <span className="dim">{t("actions.log.status.loading")}</span>
                ) : (
                  tail.map((l, i) => <div key={i}>{l || " "}</div>)
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Dialog that starts a workflow which declares `workflow_dispatch`. */
export function DispatchDialog({ api, defaultRef, onDone, onCancel }: { api: GithubApi; defaultRef: string; onDone: () => void; onCancel: () => void }) {
  const workflows = useLoad(() => api.workflows().then((w) => w.workflows.filter((x) => x.state === "active")), ["workflows"]);
  const [workflow, setWorkflow] = useState<GhWorkflow | null>(null);
  const [ref, setRef] = useState(defaultRef);
  const [values, setValues] = useState<Record<string, string>>({});
  const { run, busy, error } = useAct({ onSuccess: onDone, keepBusyOnSuccess: true });
  const chosen = workflow ?? workflows.data?.[0] ?? null;
  const repo = useContext(GhRepo);
  // null = the workflow declares no dispatch inputs; undefined = not read yet (gate off or fetching).
  const inputs = useQuery({
    queryKey: ["gh", repo?.account ?? null, repo?.owner ?? null, repo?.name ?? null, "dispatchInputs", chosen?.id, ref],
    queryFn: () => api.fileText(chosen!.path, ref).then(dispatchInputs),
    enabled: !!chosen && !!ref,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => setValues({}), [chosen?.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const runnable = Array.isArray(inputs.data);
  const start = () => {
    if (!chosen || !runnable) return;
    void run(async () => {
      const sent = Object.fromEntries((inputs.data ?? []).map((i) => [i.name, values[i.name] ?? i.default]).filter(([, v]) => v !== ""));
      await api.dispatch(chosen.id, ref, sent);
    });
  };
  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <div className="dialog gh-dispatch" role="dialog" aria-modal="true" aria-label={t("actions.dispatch.title")} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{t("actions.dispatch.title")}</h3>
        {!workflows.data ? (
          <Loading error={workflows.error} loading="actions.dispatch.status.loading" failed="actions.dispatch.error.load" />
        ) : workflows.data.length === 0 ? (
          <p className="dim">{t("actions.dispatch.empty")}</p>
        ) : (
          <>
            <label className="gh-field">
              <span>{t("actions.dispatch.label.workflow")}</span>
              <select className="input" value={chosen?.id ?? ""} onChange={(e) => setWorkflow(workflows.data!.find((w) => w.id === Number(e.target.value)) ?? null)}>
                {workflows.data.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.path.split("/").pop()})
                  </option>
                ))}
              </select>
            </label>
            <label className="gh-field">
              <span>{t("actions.dispatch.label.ref")}</span>
              <input className="input mono" value={ref} onChange={(e) => setRef(e.target.value.trim())} />
            </label>
            {inputs.isFetching ? (
              <p className="dim small">{t("actions.dispatch.status.checking")}</p>
            ) : inputs.error ? (
              <p className="gh-error">{t("actions.dispatch.error.readFile", { ref, error: errorText(inputs.error) })}</p>
            ) : inputs.data === null ? (
              <p className="gh-error">{t("actions.dispatch.error.notDispatchable")}</p>
            ) : (
              (inputs.data ?? []).map((i) => (
                <label key={i.name} className="gh-field">
                  <span>
                    {i.name}
                    {i.description ? ` · ${i.description}` : ""}
                  </span>
                  <input className="input" value={values[i.name] ?? i.default} onChange={(e) => setValues((v) => ({ ...v, [i.name]: e.target.value }))} />
                </label>
              ))
            )}
          </>
        )}
        {error && (
          <p className="gh-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={onCancel}>
            {t("common.ui.action.cancel")}
          </button>
          <button className="btn primary" disabled={busy || !chosen || !runnable || !ref} onClick={() => void start()}>
            {busy ? t("actions.dispatch.status.requesting") : t("actions.dispatch.action.run")}
          </button>
        </div>
      </div>
    </div>
  );
}
