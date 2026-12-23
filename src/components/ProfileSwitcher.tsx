import { useCallback, useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { api } from "../api";
import type { GitConfig } from "../types";
import { appAuthor, clearLocalIdentity, effectiveIdentity, IDENTITY_EVENT, identityApplied, switchProfile, updateProfile, useProfiles, writeGlobalIdentity } from "../profiles";
import { authorColor, initials } from "../authors";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { ChevronDown } from "./icons";
import { t } from "../i18n";
import { errorText } from "../errors";

interface Props {
  /** Repository of the active tab, or null on the new-tab page. */
  repo: string | null;
  onManage: () => void;
  onError: (message: string) => void;
}

/** Tab-bar button naming the active profile, with a menu to switch to another one. */
export function ProfileSwitcher({ repo, onManage, onError }: Props) {
  const { profiles, active, syncGitConfig } = useProfiles();
  const openMenu = useContextMenu();
  const [config, setConfig] = useState<GitConfig | null>(null);

  const reload = useCallback(() => {
    api
      .gitConfig(repo)
      .then(setConfig)
      .catch(() => setConfig(null));
  }, [repo]);
  useEffect(() => {
    reload();
    window.addEventListener(IDENTITY_EVENT, reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(IDENTITY_EVENT, reload);
      window.removeEventListener("focus", reload);
    };
  }, [reload]);

  // A profile without an author yet (first run) adopts the one already in ~/.gitconfig.
  const adopted = useRef(false);
  useEffect(() => {
    if (adopted.current || !config || !active || active.name || active.email) return;
    adopted.current = true;
    const name = config.global["user.name"] ?? "";
    const email = config.global["user.email"] ?? "";
    if (name || email) updateProfile(active.id, { name, email });
  }, [config, active]);

  const run = (work: Promise<void>) => void work.catch((e) => onError(errorText(e)));
  const identity = config ? effectiveIdentity(config, appAuthor(active, syncGitConfig)) : null;
  // Only a profile that is meant to be in ~/.gitconfig can be out of step with it.
  const outOfSync = syncGitConfig && !!active && !!config && !identityApplied(active, config);
  // The repository's own author setting beats the profile: commits here would carry someone else.
  const overridden = !!identity?.local;

  const menu = (): MenuItem[] => [
    { label: t("profile.switcher.title"), disabled: true },
    ...profiles.map((p): MenuItem => ({
      label: p.label || p.email || t("profile.switcher.label.unnamed"),
      hint: p.email,
      checked: p.id === active?.id,
      onClick: () => run(switchProfile(p.id)),
    })),
    "separator",
    ...(outOfSync && active ? [{ label: t("profile.switcher.action.reapply"), onClick: () => run(writeGlobalIdentity(active)) }] : []),
    ...(repo && overridden ? [{ label: t("profile.switcher.action.clearOverride", { email: identity?.email ?? "" }), onClick: () => run(clearLocalIdentity(repo)) }] : []),
    { label: t("profile.switcher.action.manage"), onClick: onManage },
  ];

  const label = active?.label || active?.email || t("profile.switcher.label.fallback");
  const notes = [
    active ? t("profile.switcher.tooltip.profile", { name: label }) : "",
    identity?.email ? t("profile.switcher.tooltip.author", { name: identity.name, email: identity.email }) : t("profile.switcher.tooltip.noAuthor"),
    overridden ? t("profile.switcher.tooltip.overridden") : "",
    outOfSync ? t("profile.switcher.tooltip.outOfSync") : "",
  ];
  return (
    <button
      className={clsx("tab-profile", (outOfSync || overridden) && "warn")}
      title={notes.filter(Boolean).join("\n")}
      aria-label={t("profile.switcher.aria.profile", { name: label })}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        openMenu({ clientX: r.left, clientY: r.bottom + 2 }, menu());
      }}
    >
      <span className="tab-profile-avatar" style={{ background: active?.email ? authorColor(active.email, active.name) : "var(--bg-3)" }} aria-hidden>
        {initials(active?.label || active?.name || "?")}
      </span>
      <span className="tab-profile-label">{overridden ? t("profile.switcher.status.overridden", { name: label }) : label}</span>
      {/* The effective author, visible at a glance: a name/email mismatch must not hide in a tooltip. */}
      {identity?.email && <span className="tab-profile-author dim small">{identity.email}</span>}
      <ChevronDown size={10} />
    </button>
  );
}
