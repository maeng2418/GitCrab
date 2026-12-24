import { useEffect, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { api } from "../api";
import { t } from "../i18n";
import { isDialogOpen } from "../overlayGuard";
import { CommitSection } from "./preferences/CommitSection";
import { EditorSection } from "./preferences/EditorSection";
import { GeneralSection } from "./preferences/GeneralSection";
import { ProfileSection } from "./preferences/ProfileSection";
import { SigningSection } from "./preferences/SigningSection";
import { SshSection } from "./preferences/SshSection";
import { ToolsSection } from "./preferences/ToolsSection";
import { UiSection } from "./preferences/UiSection";
import { useGitConfig } from "./preferences/useGitConfig";

const SECTIONS = [
  { id: "general", label: "prefs.nav.label.general" },
  { id: "profile", label: "prefs.nav.label.profile" },
  { id: "ssh", label: "prefs.nav.label.ssh" },
  { id: "ui", label: "prefs.nav.label.ui" },
  { id: "commit", label: "prefs.nav.label.commit" },
  { id: "signing", label: "prefs.nav.label.signing" },
  { id: "editor", label: "prefs.nav.label.editor" },
  { id: "tools", label: "prefs.nav.label.tools" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

interface Props {
  activeRepo: string | null;
  /** Section to open on (default: 일반). */
  initialSection?: SectionId;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function Preferences({ activeRepo, initialSection, onClose, onError }: Props) {
  const [section, setSection] = useState<SectionId>(initialSection ?? "general");
  const git = useGitConfig(activeRepo, onError);
  // A token variable in the shell makes a terminal `gh` ignore the profile's account.
  const [shellToken, setShellToken] = useState<{ variable: string; login: string } | null>(null);
  useEffect(() => {
    api
      .githubShellToken()
      .then(setShellToken)
      .catch(() => {});
  }, []);

  useEffect(() => {
    // A confirm dialog opened over Preferences owns Escape; closing both would lose the panel.
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !isDialogOpen() && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const body: Record<SectionId, ReactNode> = {
    general: <GeneralSection git={git} />,
    profile: <ProfileSection activeRepo={activeRepo} git={git} shellToken={shellToken} onError={onError} />,
    ssh: <SshSection git={git} onError={onError} />,
    ui: <UiSection />,
    commit: <CommitSection />,
    signing: <SigningSection git={git} />,
    editor: <EditorSection />,
    tools: <ToolsSection git={git} onError={onError} />,
  };

  return (
    <div className="prefs" role="dialog" aria-modal="true" aria-label={t("prefs.nav.aria.dialog")}>
      <aside className="prefs-nav">
        <button className="btn ghost prefs-exit" onClick={onClose}>
          {t("prefs.nav.action.close")}
        </button>
        {SECTIONS.map((s) => (
          <button key={s.id} className={clsx("prefs-nav-item", section === s.id && "active")} onClick={() => setSection(s.id)}>
            {t(s.label)}
          </button>
        ))}
      </aside>
      <main className="prefs-body">
        <h2>{t(SECTIONS.find((s) => s.id === section)!.label)}</h2>
        {body[section]}
        {git.saved && <div className="saved-pill">{git.saved}</div>}
      </main>
    </div>
  );
}
