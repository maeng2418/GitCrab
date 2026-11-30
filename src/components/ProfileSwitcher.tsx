import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { usePrefs } from "../prefs";
import { applyProfile, clearLocalIdentity, effectiveIdentity, IDENTITY_EVENT, matchProfile, type Profile } from "../profiles";
import { authorColor, initials } from "../authors";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { ChevronDown } from "./icons";

interface Props {
  /** Repository of the active tab, or null on the new-tab page. */
  repo: string | null;
  onManage: () => void;
  onError: (message: string) => void;
}

/** Tab-bar button showing whose identity commits will carry, with a menu to switch profile. */
export function ProfileSwitcher({ repo, onManage, onError }: Props) {
  const { prefs } = usePrefs();
  const openMenu = useContextMenu();
  const [identity, setIdentity] = useState<{ name: string; email: string; local: boolean } | null>(null);

  const reload = useCallback(() => {
    api
      .gitConfig(repo)
      .then((c) => setIdentity(effectiveIdentity(c)))
      .catch(() => setIdentity(null));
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

  const current = identity ? matchProfile(prefs.profiles, identity) : null;
  const repoName = repo?.split("/").pop();
  const run = (work: Promise<void>) => void work.catch((e) => onError(String(e).replace(/^Error: /, "")));
  const describe = (p: Profile) => `${p.name} <${p.email}>`;

  const menu = (): MenuItem[] => [
    ...(repo
      ? [
          { label: `이 저장소(${repoName})에 적용`, disabled: true },
          ...prefs.profiles.map(
            (p): MenuItem => ({ label: p.label || p.email, hint: p.email, checked: current?.id === p.id, onClick: () => run(applyProfile(repo, "local", p)) }),
          ),
          ...(identity?.local ? [{ label: "저장소 전용 설정 해제 (전역 프로필 사용)", onClick: () => run(clearLocalIdentity(repo)) }] : []),
          "separator" as const,
        ]
      : []),
    {
      label: "전역 기본값으로 적용 (모든 저장소)",
      disabled: prefs.profiles.length === 0,
      submenu: prefs.profiles.map((p): MenuItem => ({ label: p.label || p.email, hint: p.email, onClick: () => run(applyProfile(repo, "global", p)) })),
    },
    "separator",
    { label: prefs.profiles.length ? "프로필 관리…" : "프로필 추가…", onClick: onManage },
  ];

  const label = current?.label || identity?.email || "프로필";
  return (
    <button
      className="tab-profile"
      title={
        identity?.email
          ? `커밋 작성자: ${identity.name} <${identity.email}>${identity.local ? "\n(이 저장소 전용 설정)" : "\n(전역 설정)"}${current ? "" : "\n저장된 프로필과 일치하지 않습니다"}`
          : "작성자(user.name / user.email)가 설정되지 않았습니다"
      }
      aria-label={`프로필: ${current ? describe(current) : label}`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        openMenu({ clientX: r.left, clientY: r.bottom + 2 }, menu());
      }}
    >
      <span className="tab-profile-avatar" style={{ background: identity?.email ? authorColor(identity.email, identity.name) : "var(--bg-3)" }} aria-hidden>
        {identity?.name ? initials(identity.name) : "?"}
      </span>
      <span className="tab-profile-label">{label}</span>
      <ChevronDown size={10} />
    </button>
  );
}
