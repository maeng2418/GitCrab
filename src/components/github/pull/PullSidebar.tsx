import { clsx } from "clsx";
import type { GhPull, GithubApi } from "../../../github";
import { t } from "../../../i18n";
import { latestVerdicts } from "../../../pullVerdicts";
import { SideSection, PanelToggle } from "../shared";
import { REVIEW_LABEL } from "./labels";
import { ReviewBox } from "./ReviewBox";
import { IssueSidebar } from "./IssueSidebar";

interface Props {
  api: GithubApi;
  me: string;
  pr: GhPull;
  /** Each reviewer's latest verdict. */
  verdicts: ReturnType<typeof latestVerdicts>;
  reloadAll: () => void;
  onCheckout: (branch: string) => void;
}

/** Reviewing, the reviewers, assignees and labels, and checking the branch out. */
export function PullSidebar({ api, me, pr, verdicts, reloadAll, onCheckout }: Props) {
  const number = pr.number;
  /** Like `act`, but the error goes back to the caller (a picker shows it and restores its state). */
  const apply = (work: () => Promise<unknown>) => work().then(reloadAll);
  return (
    <>
      <div className="gh-side-top">
        <PanelToggle which="side" only="open" />
        <span>{t("pull.sidebar.title")}</span>
      </div>
      {pr.state === "open" && (
        <ReviewBox own={pr.user?.login === me} mine={verdicts.get(me) ?? null} onSubmit={(event, body) => api.submitReview(number, event, body).then(reloadAll)} />
      )}
      <SideSection
        title={t("pull.reviewers.title")}
        action={t("pull.reviewers.action.request")}
        picker={{
          placeholder: t("pull.reviewers.placeholder.search"),
          empty: t("pull.reviewers.empty"),
          load: () => api.assignable().then((users) => users.map((u) => u.login).filter((l) => l !== pr.user?.login)),
          selected: pr.requested_reviewers.map((u) => u.login),
          onChange: (_next, name, on) => apply(() => (on ? api.requestReviewers(number, [name]) : api.removeReviewers(number, [name]))),
        }}
      >
        {[...verdicts.entries()].map(([login, s]) => (
          <div key={login} className="gh-side-row">
            <span>{login}</span>
            <span className={clsx("gh-verdict", s.toLowerCase())}>{t(REVIEW_LABEL[s])}</span>
          </div>
        ))}
        {pr.requested_reviewers
          .filter((u) => !verdicts.has(u.login))
          .map((u) => (
            <div key={u.login} className="gh-side-row">
              <span>{u.login}</span>
              <span className="dim">{t("pull.reviewers.status.waiting")}</span>
            </div>
          ))}
        {verdicts.size === 0 && pr.requested_reviewers.length === 0 && <div className="dim">{t("pull.reviewers.status.none")}</div>}
      </SideSection>
      <IssueSidebar api={api} issue={pr} onChanged={reloadAll} />
      <SideSection title={t("pull.branch.title")}>
        <button className="btn" onClick={() => onCheckout(pr.head.ref)}>
          {t("pull.branch.action.checkout")}
        </button>
      </SideSection>
    </>
  );
}
