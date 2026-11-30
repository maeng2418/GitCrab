export interface Debounced<T> {
  (value: T): void;
  /** Runs `fn` now with the pending value, if there is one. */
  flush(): void;
}

/** Calls `fn` with the latest value once `ms` have passed without another call. */
export function debounced<T>(fn: (value: T) => void, ms: number): Debounced<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | null = null;

  const run = () => {
    timer = undefined;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    fn(value);
  };

  const d = ((value: T) => {
    pending = { value };
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(run, ms);
  }) as Debounced<T>;

  d.flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    run();
  };
  return d;
}
