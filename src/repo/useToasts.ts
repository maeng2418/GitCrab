import { useCallback, useState } from "react";

export interface Toast {
  id: number;
  kind: "info" | "warn" | "error";
  message: string;
}

export type Notify = (kind: Toast["kind"], message: string) => void;

/** Short messages in the corner of a tab. They leave by themselves. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback<Notify>((kind, message) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "info" ? 2500 : 8000);
  }, []);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((x) => x.id !== id)), []);

  return { toasts, notify, dismiss };
}
