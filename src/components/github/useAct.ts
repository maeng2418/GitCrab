import { useEffect, useRef, useState } from "react";
import { errorText } from "../../errors";
import { useEvent } from "../../useEvent";

export type ActOptions<T> = {
  onError?: (msg: string) => void;
  onSuccess?: (value: T) => void;
  /** Clone/dispatch close on success, so busy stays latched until the caller unmounts. */
  keepBusyOnSuccess?: boolean;
};

/** Shared mutation runner: busy lock, local error, unmount guard; onError diverts the message to a toast. */
export function useAct<T = unknown>(opts: ActOptions<T> = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const locked = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const reset = useEvent(() => setError(null));
  const run = useEvent(async (work: () => Promise<T>): Promise<T | undefined> => {
    if (locked.current) return undefined;
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      const value = await work();
      if (mounted.current) opts.onSuccess?.(value);
      if (!opts.keepBusyOnSuccess) {
        locked.current = false;
        if (mounted.current) setBusy(false);
      }
      return value;
    } catch (e) {
      const msg = errorText(e);
      locked.current = false;
      if (mounted.current) {
        setError(msg);
        setBusy(false);
      }
      opts.onError?.(msg);
      return undefined;
    }
  });
  return { run, busy, error, reset };
}
