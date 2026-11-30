import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "../api";

type Phase = { kind: "idle" } | { kind: "starting" } | { kind: "code"; code: string; opened: boolean } | { kind: "error"; message: string };

/**
 * Signs in a GitHub account without leaving the app: shows GitHub's one-time code, opens the
 * approval page, and reports the login once it is approved in the browser.
 */
export function GithubLogin({ account, label, onLogin }: { account: string; /** Button text; defaults by whether an account is set. */ label?: string; onLogin: (login: string) => void }) {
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
      setPhase({ kind: "error", message: String(e).replace(/^Error: /, "") });
    } finally {
      active.current = false;
    }
  };

  if (phase.kind === "code") {
    return (
      <div className="gh-login" role="status">
        <span>
          일회용 코드 <strong className="mono gh-login-code">{phase.code}</strong>
        </span>
        <button
          className="btn small primary"
          onClick={() => {
            void navigator.clipboard.writeText(phase.code);
            void api.openGithubDevicePage();
            setPhase({ ...phase, opened: true });
          }}
        >
          코드 복사하고 GitHub 열기
        </button>
        <button className="btn small ghost" onClick={() => void api.githubLoginCancel()}>
          취소
        </button>
        <span className="pref-help">{phase.opened ? "브라우저에서 코드를 붙여 넣고 승인하면 자동으로 완료됩니다…" : account ? `브라우저에서 ${account} 계정인지 확인한 뒤 코드를 입력하세요.` : "브라우저에서 로그인할 계정을 확인한 뒤 코드를 입력하세요."}</span>
      </div>
    );
  }
  return (
    <div className="gh-login">
      <button className="btn small" disabled={phase.kind === "starting"} onClick={() => void start()}>
        {phase.kind === "starting" ? "준비 중…" : (label ?? (account ? "다른 계정으로 로그인" : "GitHub 로그인"))}
      </button>
      {phase.kind === "error" && <span className="pref-help gh-login-error">{phase.message}</span>}
    </div>
  );
}
