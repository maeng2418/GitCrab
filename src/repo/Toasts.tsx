import { clsx } from "clsx";
import type { Toast } from "./useToasts";

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={clsx("toast", t.kind)} role={t.kind === "error" ? "alert" : "status"}>
          <pre>{t.message}</pre>
          <button className="btn ghost small" onClick={() => dismiss(t.id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
