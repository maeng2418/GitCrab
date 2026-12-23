import { clsx } from "clsx";
import { mergeBlocker, type GhPull, type GithubApi, type MergeMethod } from "../../../github";
import { t, tn, type Key } from "../../../i18n";
import { usePrefs } from "../../../prefs";
import { checkSummary } from "../../../pullVerdicts";
import { useContextMenu, type MenuItem } from "../../ContextMenu";
import { useDialogs } from "../../Dialogs";
import { ChevronDown, ChevronRight } from "../../icons";
import { FETCH_NOW } from "../shared";
import type { useAct } from "../useAct";
import type { PullRequest } from "./usePullRequest";

const MERGE_LABEL: Record<MergeMethod, Key> = { squash: "pull.mergeBox.option.squash", merge: "pull.mergeBox.option.merge", rebase: "pull.mergeBox.option.rebase" };

interface Props {
  api: GithubApi;
  pr: GhPull;
  checks: PullRequest["checks"];
  decision: string | null;
  /** How the repository allows merging; null until it is loaded. */
  repo: PullRequest["repoInfo"]["data"];
  approvals: number;
  /** Reviewers who asked for changes. */
  changes: number;
  act: ReturnType<typeof useAct>["run"];
  busy: boolean;
}

/** Whether the pull request can merge and why not, with the buttons to merge, close and reopen it. */
export function MergeBox({ api, pr, checks, decision, repo, approvals, changes, act, busy }: Props) {
  const { prefs, update } = usePrefs();
  const dialogs = useDialogs();
  const openMenu = useContextMenu();
  const number = pr.number;
  const { failing, pending } = checkSummary(checks.data ?? []);
  const methods = (["squash", "merge", "rebase"] as MergeMethod[]).filter(
    (m) => !repo || (m === "squash" ? repo.allow_squash_merge : m === "merge" ? repo.allow_merge_commit : repo.allow_rebase_merge) !== false,
  );
  const merge = async (method: MergeMethod) => {
    const ok = await dialogs.confirm({
      title: t(MERGE_LABEL[method]),
      message: t("pull.mergeBox.confirm.merge", { number: pr.number, title: pr.title, head: pr.head.ref, base: pr.base.ref }),
      confirmLabel: t("pull.mergeBox.action.merge"),
    });
    if (ok)
      void act(async () => {
        await api.mergePull(number, method);
        // The merge moved refs on origin; the graph should show it without waiting for the next auto-fetch.
        window.dispatchEvent(new Event(FETCH_NOW));
      });
  };
  const closePull = async () => {
    const ok = await dialogs.confirm({
      title: t("pull.closeDialog.title"),
      message: t("pull.closeDialog.confirm", { number: pr.number, title: pr.title }),
      confirmLabel: t("pull.mergeBox.action.close"),
    });
    if (ok) void act(() => api.updatePull(number, { state: "closed" }));
  };
  const menuAt = (e: React.MouseEvent<HTMLElement>, items: MenuItem[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu({ clientX: r.left, clientY: r.bottom + 2 }, items);
  };

  const blocker = mergeBlocker(pr, decision);
  const mergeBlocked = blocker !== null;
  const mergeFacts = [
    {
      id: "checks",
      tone: failing ? "bad" : pending ? "wait" : "ok",
      text: !checks.data?.length
        ? t("pull.mergeBox.status.noChecks")
        : failing
          ? t("pull.mergeBox.status.checksFailed", { n: failing })
          : pending
            ? t("pull.mergeBox.status.checksPending", { n: pending })
            : t("pull.mergeBox.status.checksPassed", { n: checks.data.length }),
    },
    {
      id: "reviews",
      tone: changes ? "wait" : approvals ? "ok" : "none",
      text: t("pull.mergeBox.status.approvals", { n: approvals }) + (changes > 0 ? ` · ${t("pull.mergeBox.status.changesRequested", { n: changes })}` : ""),
    },
    {
      id: "conflicts",
      tone: pr.mergeable === false ? "bad" : pr.mergeable ? "ok" : "none",
      text: pr.merged
        ? t("pull.mergeBox.status.merged")
        : pr.mergeable === false
          ? t("pull.mergeBox.status.conflict", { base: pr.base.ref })
          : pr.mergeable
            ? t("pull.mergeBox.status.noConflict", { base: pr.base.ref })
            : t("pull.mergeBox.status.checking"),
    },
  ];
  /** The box's edge colour: what the pull request needs before it can merge. */
  const mergeTone = pr.state !== "open" ? "idle" : blocker ? "blocked" : "ready";

  return (
    <div className={clsx("gh-merge", mergeTone, prefs.ghMergeOpen && "open")}>
      {/* One line: the state that matters, a summary, and the actions. The rest unfolds below. */}
      <div className="gh-merge-head" onClick={() => update({ ghMergeOpen: !prefs.ghMergeOpen })}>
        <button className="gh-merge-toggle" aria-expanded={prefs.ghMergeOpen} aria-label={t("pull.mergeBox.aria.details")}>
          {prefs.ghMergeOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <span className="gh-merge-lead">
          {pr.merged
            ? t("pull.mergeBox.status.merged")
            : pr.state !== "open"
              ? t("pull.mergeBox.status.closed")
              : blocker
                ? tn("pull.mergeBox.status.blocked", { reason: <span className="gh-merge-reason">{blocker}</span> })
                : t("pull.mergeBox.status.ready")}
        </span>
        {/* Always present so the buttons stay at the right edge; empty while unfolded. */}
        <span className="gh-merge-summary">
          {!prefs.ghMergeOpen &&
            mergeFacts.map((f) => (
              <span key={f.id} className={f.tone}>
                {f.text}
              </span>
            ))}
        </span>
        <span className="gh-merge-actions" onClick={(e) => e.stopPropagation()}>
          {!pr.merged && (
            <button
              className={clsx("btn", pr.state === "open" && "danger")}
              disabled={busy}
              onClick={() => void (pr.state === "open" ? closePull() : act(() => api.updatePull(number, { state: "open" })))}
            >
              {pr.state === "open" ? t("pull.mergeBox.action.close") : t("pull.mergeBox.action.reopen")}
            </button>
          )}
          {pr.state === "open" && (
            <button
              className="btn gh-merge-btn"
              disabled={busy || mergeBlocked || methods.length === 0}
              title={blocker ?? undefined}
              onClick={(e) =>
                methods.length > 1
                  ? menuAt(
                      e,
                      methods.map((m) => ({ label: t(MERGE_LABEL[m]), onClick: () => void merge(m) })),
                    )
                  : void merge(methods[0])
              }
            >
              {pr.draft ? t("pull.mergeBox.status.draft") : methods.length > 1 ? t("pull.mergeBox.action.mergeMenu") : t(MERGE_LABEL[methods[0] ?? "merge"])}
            </button>
          )}
        </span>
      </div>
      {prefs.ghMergeOpen && (
        <ul className="gh-merge-facts">
          {mergeFacts.map((f) => (
            <li key={f.id} className={f.tone}>
              {f.text}
            </li>
          ))}
          {blocker && pr.state === "open" && <li className="bad gh-merge-blocker">{t("pull.mergeBox.status.blocked", { reason: blocker })}</li>}
        </ul>
      )}
    </div>
  );
}
