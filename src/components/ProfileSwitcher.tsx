import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { GitConfig } from "../types";
import { clearLocalIdentity, effectiveIdentity, IDENTITY_EVENT, identityApplied, switchProfile, updateProfile, useProfiles, writeGlobalIdentity } from "../profiles";
import { authorColor, initials } from "../authors";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { ChevronDown } from "./icons";

interface Props {
  /** Repository of the active tab, or null on the new-tab page. */
  repo: string | null;
  onManage: () => void;
  onError: (message: string) => void;
}

/** Tab-bar button naming the active profile, with a menu to switch to another one. */
export function ProfileSwitcher({ repo, onManage, onError }: Props) {
  const { profiles, active } = useProfiles();
  const openMenu = useContextMenu();
  const [config, setConfig] = useState<GitConfig | null>(null);

  const reload = useCallback(() => {
    api.gitConfig(repo).then(setConfig).catch(() => setConfig(null));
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

  const run = (work: Promise<void>) => void work.catch((e) => onError(String(e).replace(/^Error: /, "")));
  const identity = config ? effectiveIdentity(config) : null;
  const outOfSync = !!active && !!config && !identityApplied(active, config);
  // The repository's own author setting beats the profile: commits here would carry someone else.
  const overridden = !!identity?.local;

  const menu = (): MenuItem[] => [
    { label: "프로필 전환", disabled: true },
    ...profiles.map(
      (p): MenuItem => ({
        label: p.label || p.email || "이름 없는 프로필",
        hint: p.email,
        checked: p.id === active?.id,
        onClick: () => run(switchProfile(p.id)),
      }),
    ),
    "separator",
    ...(outOfSync && active ? [{ label: "~/.gitconfig에 이 프로필 작성자 다시 적용", onClick: () => run(writeGlobalIdentity(active)) }] : []),
    ...(repo && overridden ? [{ label: `이 저장소 전용 작성자 해제 (${identity?.email})`, onClick: () => run(clearLocalIdentity(repo)) }] : []),
    { label: "프로필 관리…", onClick: onManage },
  ];

  const label = active?.label || active?.email || "프로필";
  const notes = [
    active ? `프로필: ${label}` : "",
    identity?.email ? `커밋 작성자: ${identity.name} <${identity.email}>` : "작성자(user.name / user.email)가 설정되지 않았습니다",
    overridden ? "이 저장소는 전용 작성자 설정이 있어 프로필과 다르게 커밋됩니다. 클릭해서 해제할 수 있습니다" : "",
    outOfSync ? "~/.gitconfig의 작성자가 이 프로필과 다릅니다" : "",
  ];
  return (
    <button
      className={`tab-profile${outOfSync || overridden ? " warn" : ""}`}
      title={notes.filter(Boolean).join("\n")}
      aria-label={`프로필: ${label}`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        openMenu({ clientX: r.left, clientY: r.bottom + 2 }, menu());
      }}
    >
      <span className="tab-profile-avatar" style={{ background: active?.email ? authorColor(active.email, active.name) : "var(--bg-3)" }} aria-hidden>
        {initials(active?.label || active?.name || "?")}
      </span>
      <span className="tab-profile-label">{overridden ? `${label} · 저장소 전용 작성자` : label}</span>
      <ChevronDown size={10} />
    </button>
  );
}
