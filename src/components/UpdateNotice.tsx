import { useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { t } from "../i18n";
import { usePrefs } from "../prefs";

/** Fired with an `Update` when a check started elsewhere (Preferences) found one. */
export const UPDATE_FOUND_EVENT = "gitcrab:update-found";

const RECHECK_MS = 6 * 60 * 60 * 1000;

type Phase = { kind: "idle" } | { kind: "downloading"; percent: number | null } | { kind: "installing" } | { kind: "error"; reason: string };

const errorText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

/**
 * Card in the bottom-right corner when a newer release exists. Unless turned off in Preferences,
 * checks on launch and every six hours; a failed check stays silent (offline, rate limit) and the
 * next one tries again.
 */
export function UpdateNotice() {
  const auto = usePrefs().prefs.autoUpdateCheck;
  const [update, setUpdate] = useState<Update | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // "Later" hides this version until the next launch; a newer one shows again.
  const dismissed = useRef<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    // A dev build has no release to compare against.
    if (import.meta.env.DEV || !auto) return;
    let alive = true;
    const run = () => {
      if (busy.current) return;
      check()
        .then((found) => {
          if (alive && found && found.version !== dismissed.current) setUpdate(found);
        })
        .catch(() => {});
    };
    run();
    const timer = window.setInterval(run, RECHECK_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [auto]);

  // A check the user asked for shows the card even for a version they put off before.
  useEffect(() => {
    const onFound = (e: Event) => {
      if (!busy.current) setUpdate((e as CustomEvent<Update>).detail);
    };
    window.addEventListener(UPDATE_FOUND_EVENT, onFound);
    return () => window.removeEventListener(UPDATE_FOUND_EVENT, onFound);
  }, []);

  if (!update) return null;

  const install = async () => {
    busy.current = true;
    setPhase({ kind: "downloading", percent: null });
    try {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        else if (event.event === "Progress") {
          done += event.data.chunkLength;
          setPhase({ kind: "downloading", percent: total ? Math.min(100, Math.round((done / total) * 100)) : null });
        } else setPhase({ kind: "installing" });
      });
      await relaunch();
    } catch (e) {
      busy.current = false;
      setPhase({ kind: "error", reason: errorText(e) });
    }
  };

  const later = () => {
    dismissed.current = update.version;
    setUpdate(null);
    setPhase({ kind: "idle" });
  };

  const working = phase.kind === "downloading" || phase.kind === "installing";

  return (
    <div className="update-notice" role="status" aria-live="polite">
      <div className="update-notice-title">{t("update.notice.title")}</div>
      <div className="dim mono">
        {update.currentVersion} → {update.version}
      </div>
      {phase.kind === "downloading" && (
        <>
          <div className="dim">
            {t("update.notice.status.downloading")}
            {phase.percent !== null && ` ${phase.percent}%`}
          </div>
          <progress max={100} value={phase.percent ?? undefined} />
        </>
      )}
      {phase.kind === "installing" && <div className="dim">{t("update.notice.status.installing")}</div>}
      {phase.kind === "error" && <p className="update-notice-error">{t("update.notice.error.failed", { reason: phase.reason })}</p>}
      {!working && (
        <div className="update-notice-actions">
          <button className="btn ghost" onClick={later}>
            {t("update.notice.action.later")}
          </button>
          <button className="btn primary" onClick={() => void install()}>
            {t("update.notice.action.install")}
          </button>
        </div>
      )}
    </div>
  );
}
