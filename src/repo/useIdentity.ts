import { useEffect, useState } from "react";
import { api } from "../api";
import type { Identity } from "../authors";
import { effectiveIdentity, IDENTITY_EVENT } from "../profiles";

/** Effective author identity (local config overrides global); re-read when the tab gains focus. */
export function useIdentity({ repo, active, authorName, authorEmail }: { repo: string; active: boolean } & Parameters<typeof effectiveIdentity>[1]) {
  const [me, setMe] = useState<Identity | null>(null);

  useEffect(() => {
    if (!active) return;
    const read = () =>
      api
        .gitConfig(repo)
        .then((c) => setMe(effectiveIdentity(c, { authorName, authorEmail })))
        .catch(() => setMe(null));
    void read();
    // A profile switch changes who "me" is.
    window.addEventListener(IDENTITY_EVENT, read);
    return () => window.removeEventListener(IDENTITY_EVENT, read);
  }, [repo, active, authorName, authorEmail]);

  return me;
}
