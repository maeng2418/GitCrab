import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "../api";
import { t, tn } from "../i18n";
import { errorText } from "../errors";

type Phase = { kind: "idle" } | { kind: "starting" } | { kind: "code"; code: string; opened: boolean } | { kind: "error"; message: string };

/**
 * Signs in a GitHub account without leaving the app: shows GitHub's one-time code, opens the
 * approval page, and reports the login once it is approved in the browser.
 */
export function GithubLogin({
  account,
  label,
  onLogin,
}: {
  account: string;
  /** Button text; defaults by whether an account is set. */ label?: string;
  onLogin: (login: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const active = useRef(false);

  useEffect(() => {
    const off = listen<string>("github-login-code", (e) => {
      if (active.current) setPhase({ kind: "code", code: e.payload, opened: false });
    });
    return () => {
      void off.then((f) => f());
      // Leaving Preferences abandons the sign-in.
      if (active.current) void api.githubLoginCancel();
    };
  }, []);

  const start = async () => {
    active.current = true;
    setPhase({ kind: "starting" });
    try {
      onLogin(await api.githubLogin());
      setPhase({ kind: "idle" });
    } catch (e) {
      setPhase({ kind: "error", message: errorText(e) });
    } finally {
      active.current = false;
    }
  };

  if (phase.kind === "code") {
    return (
      <div className="gh-login" role="status">
        <span>{tn("profile.githubLogin.label.code", { code: <strong className="mono gh-login-code">{phase.code}</strong> })}</span>
        <button
          className="btn small primary"
          onClick={() => {
            void navigator.clipboard.writeText(phase.code);
            void api.openGithubDevicePage();
            setPhase({ ...phase, opened: true });
          }}
        >
          {t("profile.githubLogin.action.open")}
        </button>
        <button className="btn small ghost" onClick={() => void api.githubLoginCancel()}>
          {t("common.ui.action.cancel")}
        </button>
        <span className="pref-help">
          {phase.opened ? t("profile.githubLogin.help.opened") : account ? t("profile.githubLogin.help.checkAccount", { account }) : t("profile.githubLogin.help.checkAny")}
        </span>
      </div>
    );
  }
  return (
    <div className="gh-login">
      <button className="btn small" disabled={phase.kind === "starting"} onClick={() => void start()}>
        {phase.kind === "starting"
          ? t("profile.githubLogin.status.starting")
          : (label ?? (account ? t("profile.githubLogin.action.loginOther") : t("profile.githubLogin.action.login")))}
      </button>
      {phase.kind === "error" && <span className="pref-help gh-login-error">{phase.message}</span>}
    </div>
  );
}
