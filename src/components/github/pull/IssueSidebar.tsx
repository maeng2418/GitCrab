import type { GithubApi } from "../../../github";
import { t } from "../../../i18n";
import { Avatar, LabelChip, SideSection } from "../shared";

/** Assignees and labels: shared by pull requests and issues. */
export function IssueSidebar({
  api,
  issue,
  onChanged,
}: {
  api: GithubApi;
  issue: { number: number; assignees: { login: string }[]; labels: { name: string; color: string }[] };
  /** Re-read the item after a change. */ onChanged: () => void;
}) {
  const assignees = issue.assignees.map((a) => a.login);
  const labels = issue.labels.map((l) => l.name);
  return (
    <>
      <SideSection
        title={t("pull.assignees.title")}
        action={t("pull.assignees.action.change")}
        picker={{
          placeholder: t("pull.assignees.placeholder.search"),
          empty: t("pull.assignees.empty"),
          load: () => api.assignable().then((u) => u.map((x) => x.login)),
          selected: assignees,
          onChange: (next) => api.setAssignees(issue.number, next).then(onChanged),
        }}
      >
        {assignees.length ? (
          assignees.map((a) => (
            <div key={a} className="gh-side-row">
              <span className="gh-user">
                <Avatar login={a} size={18} />
                {a}
              </span>
            </div>
          ))
        ) : (
          <div className="dim">{t("pull.assignees.status.none")}</div>
        )}
      </SideSection>
      <SideSection
        title={t("pull.labels.title")}
        action={t("common.ui.action.add")}
        picker={{
          placeholder: t("pull.labels.placeholder.search"),
          empty: t("pull.labels.empty"),
          load: () => api.repoLabels().then((l) => l.map((x) => x.name)),
          selected: labels,
          onChange: (next) => api.setLabels(issue.number, next).then(onChanged),
        }}
      >
        {issue.labels.length ? (
          <div className="gh-chips">
            {issue.labels.map((l) => (
              <LabelChip key={l.name} label={l} />
            ))}
          </div>
        ) : (
          <div className="dim">{t("pull.labels.status.none")}</div>
        )}
      </SideSection>
    </>
  );
}
