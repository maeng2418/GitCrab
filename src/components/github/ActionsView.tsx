import { useEffect, useState } from "react";
import { dispatchInputs, duration, runState, RUN_LABEL, type GhJob, type GhRun, type GithubApi, type GhWorkflow } from "../../github";
import { useContextMenu } from "../ContextMenu";
import { ago, errorText, Loading, StatePill, useLoad, useRefresh, PanelToggle, CloseToGraph } from "./shared";

const EVENT_LABEL: Record<string, string> = { workflow_dispatch: "수동 실행", push: "push", pull_request: "pull_request", schedule: "예약 실행" };
const MARK = { success: "✓", failure: "×", running: "●", waiting: "○", cancelled: "–", skipped: "–" } as const;

export function RunRow({ run, selected, onClick }: { run: GhRun; selected: boolean; onClick: () => void }) {
  const s = runState(run.status, run.conclusion);
  return (
    <li>
      <button className={`gh-row${selected ? " on" : ""}`} onClick={onClick}>
        <span className={`gh-run-dot ${s}`} aria-hidden>
          {MARK[s]}
        </span>
        <span className="gh-row-main">
          <span className="gh-row-title">{run.display_title}</span>
          <span className="dim small">
            {run.name} #{run.run_number} · <span className="mono">{run.head_branch ?? run.head_sha.slice(0, 7)}</span> · {EVENT_LABEL[run.event] ?? run.event}
          </span>
        </span>
        <span className="gh-row-end">
          <span className={`gh-run-text ${s}`}>{RUN_LABEL[s]}</span>
          <span className="dim small">{ago(run.created_at)}</span>
        </span>
      </button>
    </li>
  );
}

export function RunDetail({ api, id, onChanged, onOpenUrl, onError }: { api: GithubApi; id: number; onChanged: () => void; onOpenUrl: (url: string) => void; onError: (m: string) => void }) {
  const run = useLoad(() => api.run(id));
  const jobs = useLoad(() => api.jobs(id).then((j) => j.jobs));
  const [jobId, setJobId] = useState<number | null>(null);
  useRefresh(run.reload, jobs.reload);
  const openMenu = useContextMenu();
  const active = run.data ? run.data.status !== "completed" : false;

  // GitHub pushes nothing: re-read while the run is still going.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      run.reload();
      jobs.reload();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [active, run.reload, jobs.reload]);
  // Tell the list when the run reaches its final state.
  useEffect(() => {
    if (run.data && !active) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const job: GhJob | null = jobs.data?.find((j) => j.id === jobId) ?? jobs.data?.find((j) => j.status === "in_progress") ?? jobs.data?.[0] ?? null;
  const jobDone = job?.status === "completed";
  const log = useLoad(() => (job && jobDone ? api.jobLog(job.id) : Promise.resolve(null)), [job?.id, jobDone]);

  if (!run.data) return <Loading error={run.error} what="실행 정보를" />;
  const r = run.data;
  const s = runState(r.status, r.conclusion);
  const act = (work: () => Promise<unknown>) =>
    void work()
      .then(() => (run.reload(), jobs.reload(), onChanged()))
      .catch((e) => onError(errorText(e)));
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
          <StatePill kind={s === "running" || s === "waiting" ? "running" : s === "success" ? "success" : s === "failure" ? "failure" : "neutral"}>{RUN_LABEL[s]}</StatePill>
          <h2>
            {r.display_title} <span className="dim">#{r.run_number}</span>
          </h2>
          {active ? (
            <button className="btn danger" onClick={() => act(() => api.cancelRun(id))}>
              실행 취소
            </button>
          ) : (
            <button
              className="btn"
              onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                openMenu({ clientX: b.left, clientY: b.bottom + 2 }, [
                  { label: "모든 job 다시 실행", onClick: () => act(() => api.rerun(id, false)) },
                  { label: "실패한 job만 다시 실행", disabled: s !== "failure", onClick: () => act(() => api.rerun(id, true)) },
                ]);
              }}
            >
              다시 실행 ▾
            </button>
          )}
          <button className="btn" onClick={() => onOpenUrl(r.html_url)}>
            브라우저에서 열기
          </button>
          <CloseToGraph />
        </div>
        <div className="dim small">
          <strong className="gh-strong">{r.actor.login}</strong> · {r.name} · {EVENT_LABEL[r.event] ?? r.event} · <span className="mono gh-ref">{r.head_branch ?? ""}</span> · 커밋 <span className="mono">{r.head_sha.slice(0, 7)}</span> · {duration(r.run_started_at, active ? null : r.updated_at)}
          {active ? " 경과 · 5초마다 갱신" : ""}
        </div>
        {active && steps.length > 0 && (
          <div className="gh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="현재 job 진행률">
            <div style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
          </div>
        )}
      </header>
      <div className="gh-detail-body">
        <div className="gh-jobs">
          <div className="gh-side-title">
            <span>JOBS</span>
          </div>
          {!jobs.data && <Loading error={jobs.error} what="job을" />}
          {jobs.data?.map((j) => {
            const js = runState(j.status, j.conclusion);
            return (
              <button key={j.id} className={`gh-job${job?.id === j.id ? " on" : ""}`} onClick={() => setJobId(j.id)}>
                <span className={`gh-run-text ${js}`} aria-hidden>
                  {MARK[js]}
                </span>
                <span className="gh-row-title">{j.name}</span>
                <span className="dim small">{js === "waiting" ? "대기" : duration(j.started_at, j.completed_at)}</span>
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
                      <span className={`gh-run-text ${ss}`} aria-hidden>
                        {MARK[ss]}
                      </span>
                      <span className="gh-row-title">{st.name}</span>
                      <span className="dim small">{ss === "waiting" ? "" : duration(st.started_at, st.completed_at)}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="gh-log mono" aria-label="job 로그">
                {!jobDone ? (
                  <span className="dim">GitHub는 job이 끝난 뒤에 로그를 제공합니다. 진행 상황은 위 단계 목록에서 확인하세요.</span>
                ) : log.error ? (
                  <span className="gh-error">로그를 불러오지 못했습니다: {log.error}</span>
                ) : log.data === null ? (
                  <span className="dim">로그 불러오는 중…</span>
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
  const workflows = useLoad(() => api.workflows().then((w) => w.workflows.filter((x) => x.state === "active")));
  const [workflow, setWorkflow] = useState<GhWorkflow | null>(null);
  const [ref, setRef] = useState(defaultRef);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = workflow ?? workflows.data?.[0] ?? null;
  const inputs = useLoad(() => (chosen && ref ? api.fileText(chosen.path, ref).then(dispatchInputs) : Promise.resolve(undefined)), [chosen?.id, ref]);
  useEffect(() => setValues({}), [chosen?.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const runnable = Array.isArray(inputs.data);
  const start = async () => {
    if (!chosen || !runnable) return;
    setBusy(true);
    setError(null);
    try {
      const sent = Object.fromEntries((inputs.data ?? []).map((i) => [i.name, values[i.name] ?? i.default]).filter(([, v]) => v !== ""));
      await api.dispatch(chosen.id, ref, sent);
      onDone();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <div className="dialog gh-dispatch" role="dialog" aria-modal="true" aria-label="워크플로 실행" onMouseDown={(e) => e.stopPropagation()}>
        <h3>워크플로 실행</h3>
        {!workflows.data ? (
          <Loading error={workflows.error} what="워크플로를" />
        ) : workflows.data.length === 0 ? (
          <p className="dim">이 저장소에는 활성화된 워크플로가 없습니다.</p>
        ) : (
          <>
            <label className="gh-field">
              <span>워크플로</span>
              <select className="input" value={chosen?.id ?? ""} onChange={(e) => setWorkflow(workflows.data!.find((w) => w.id === Number(e.target.value)) ?? null)}>
                {workflows.data.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.path.split("/").pop()})
                  </option>
                ))}
              </select>
            </label>
            <label className="gh-field">
              <span>브랜치 또는 태그</span>
              <input className="input mono" value={ref} onChange={(e) => setRef(e.target.value.trim())} />
            </label>
            {inputs.loading ? (
              <p className="dim small">워크플로 정의 확인 중…</p>
            ) : inputs.error ? (
              <p className="gh-error">{ref} 에서 워크플로 파일을 읽지 못했습니다: {inputs.error}</p>
            ) : inputs.data === null ? (
              <p className="gh-error">이 워크플로는 workflow_dispatch를 선언하지 않아 직접 실행할 수 없습니다.</p>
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
            취소
          </button>
          <button className="btn primary" disabled={busy || !chosen || !runnable || !ref} onClick={() => void start()}>
            {busy ? "요청 중…" : "실행"}
          </button>
        </div>
      </div>
    </div>
  );
}
