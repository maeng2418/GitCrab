import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Returns a function whose identity never changes but which always calls the latest `fn`.
 * Only call the result from event handlers and effects, never during render.
 */
export function useEvent<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
