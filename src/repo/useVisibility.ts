import { useCallback, useMemo, useState } from "react";
import { VisibilitySchema } from "../schemas";
import type { Visibility } from "../types";

function loadVisibility(repo: string): Visibility {
  try {
    const v = VisibilitySchema.safeParse(JSON.parse(localStorage.getItem(`gitcrab.vis:${repo}`) ?? "{}"));
    return v.success ? v.data : { solo: [], hidden: [] };
  } catch {
    return { solo: [], hidden: [] };
  }
}

/** Which refs the graph shows, remembered per repository. */
export function useVisibility(repo: string) {
  const [visibility, setVisibility] = useState<Visibility>(() => loadVisibility(repo));
  const saveVisibility = useCallback(
    (next: Visibility) => {
      localStorage.setItem(`gitcrab.vis:${repo}`, JSON.stringify(next));
      setVisibility(next);
    },
    [repo],
  );
  const soloed = useMemo(() => new Set(visibility.solo), [visibility]);
  const hidden = useMemo(() => new Set(visibility.hidden), [visibility]);
  const toggleSolo = useCallback(
    (full: string) => saveVisibility({ ...visibility, solo: soloed.has(full) ? visibility.solo.filter((r) => r !== full) : [...visibility.solo, full] }),
    [visibility, soloed, saveVisibility],
  );
  const toggleHidden = useCallback(
    (full: string) => saveVisibility({ ...visibility, hidden: hidden.has(full) ? visibility.hidden.filter((r) => r !== full) : [...visibility.hidden, full] }),
    [visibility, hidden, saveVisibility],
  );
  const clearSolo = useCallback(() => saveVisibility({ ...visibility, solo: [] }), [visibility, saveVisibility]);

  return { visibility, soloed, hidden, toggleSolo, toggleHidden, clearSolo };
}
