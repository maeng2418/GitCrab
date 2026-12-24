import { clsx } from "clsx";
import { errorText } from "../../errors";
import { t, tn } from "../../i18n";
import {
  addProfile,
  clearLocalIdentity,
  missingIdentityFields,
  removeProfile,
  setSyncGitConfig,
  switchProfile,
  updateProfile,
  useProfiles,
  writeGlobalIdentity,
  type Profile,
} from "../../profiles";
import { useDialogs } from "../Dialogs";
import { GithubLogin } from "../GithubLogin";
import { Check, CommitInput } from "./fields";
import type { GitConfigAccess } from "./useGitConfig";

interface Props {
  activeRepo: string | null;
  git: GitConfigAccess;
  /** A token variable in the shell makes a terminal `gh` ignore the profile's account. */
  shellToken: { variable: string; login: string } | null;
  onError: (msg: string) => void;
}

export function ProfileSection({ activeRepo, git: { g, l, reloadConfig }, shellToken, onError }: Props) {
  const { profiles, active, syncGitConfig } = useProfiles();
  const dialogs = useDialogs();
  const repoName = activeRepo?.split("/").pop();
  return (
    <>
      <p className="pref-help">{t("prefs.profiles.help.intro")}</p>
      <Check
        checked={syncGitConfig}
        onChange={(on) =>
          void setSyncGitConfig(on)
            .then(reloadConfig)
            .catch((e) => onError(errorText(e)))
        }
      >
        {t("prefs.profiles.option.syncGitConfig")}
      </Check>
      <p className="pref-help">{t(syncGitConfig ? "prefs.profiles.help.syncOn" : "prefs.profiles.help.syncOff")}</p>
      <div className="profile-list">
        {profiles.map((p) => {
          const isActive = p.id === active?.id;
          const edit = (patch: Partial<Omit<Profile, "id">>) => {
            updateProfile(p.id, patch);
            // The active profile is what ~/.gitconfig mirrors.
            if (isActive && syncGitConfig && ("name" in patch || "email" in patch))
              void writeGlobalIdentity({ ...p, ...patch })
                .then(reloadConfig)
                .catch((e) => onError(errorText(e)));
          };
          return (
            <div key={p.id} className={clsx("profile-card", isActive && "active")}>
              <div className="profile-grid">
                <label>
                  <span>{t("prefs.profiles.label.name")}</span>
                  <CommitInput value={p.label} placeholder={t("prefs.profiles.placeholder.name")} onCommit={(label) => edit({ label })} />
                </label>
                <label>
                  <span>{t("prefs.profiles.label.authorName")}</span>
                  <CommitInput value={p.name} onCommit={(name) => edit({ name })} />
                </label>
                <label>
                  <span>{t("prefs.profiles.label.email")}</span>
                  <CommitInput value={p.email} onCommit={(email) => edit({ email })} />
                </label>
                <label title={t("prefs.profiles.tooltip.github")}>
                  <span>{t("prefs.profiles.label.github")}</span>
                  <CommitInput value={p.github ?? ""} placeholder={t("prefs.profiles.placeholder.github")} mono onCommit={(github) => edit({ github: github.trim() })} />
                </label>
                <GithubLogin account="" label={p.github ? t("prefs.profiles.action.loginOther") : t("prefs.profiles.action.login")} onLogin={(github) => edit({ github })} />
              </div>
              {syncGitConfig && missingIdentityFields(p, true).length > 0 && (
                <p className="profile-note" role="status">
                  {t("prefs.profiles.message.incomplete")}
                </p>
              )}
              {isActive && p.github && shellToken && shellToken.login.toLowerCase() !== p.github.toLowerCase() && (
                <p className="profile-note" role="status">
                  {tn("prefs.profiles.message.shellToken", {
                    variable: <code>{shellToken.variable}</code>,
                    login: <strong>{shellToken.login}</strong>,
                    account: <strong>{p.github}</strong>,
                  })}
                </p>
              )}
              <div className="profile-actions">
                {isActive ? (
                  <span className="profile-current">{t("prefs.profiles.status.active")}</span>
                ) : (
                  <>
                    <button className="btn small" onClick={() => void switchProfile(p.id).catch((e) => onError(errorText(e)))}>
                      {t("prefs.profiles.action.switch")}
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={async () => {
                        const ok = await dialogs.confirm({
                          title: t("prefs.profiles.title.delete"),
                          message: t("prefs.profiles.confirm.delete", { name: p.label || p.email || t("prefs.profiles.label.unnamed") }),
                          confirmLabel: t("common.ui.action.delete"),
                        });
                        if (ok) removeProfile(p.id);
                      }}
                    >
                      {t("common.ui.action.delete")}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="profile-add">
        <button className="btn small" title={t("prefs.profiles.tooltip.add")} onClick={() => addProfile()}>
          {t("prefs.profiles.action.add")}
        </button>
      </div>
      {activeRepo && (l("user.name") || l("user.email")) && (
        <div className="profile-override" role="status">
          <p>
            {tn("prefs.profiles.message.override", {
              repo: <strong>{repoName}</strong>,
              name: l("user.name") || (!syncGitConfig && active?.name.trim()) || g("user.name"),
              email: l("user.email") || (!syncGitConfig && active?.email.trim()) || g("user.email"),
            })}
          </p>
          <button
            className="btn small"
            onClick={() =>
              void clearLocalIdentity(activeRepo)
                .then(reloadConfig)
                .catch((e) => onError(errorText(e)))
            }
          >
            {t("prefs.profiles.action.clearOverride")}
          </button>
        </div>
      )}
    </>
  );
}
