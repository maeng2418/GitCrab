import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { errorText } from "../errors";
import { LruCache } from "../lruCache";
import type { CommitDetail } from "../types";
import type { Notify } from "./useToasts";
import { WIP } from "./wip";

/** Commit details for the selected row. */
export function useCommitDetail({ repo, selected, notify }: { repo: string; selected: string | null; notify: Notify }) {
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by the panel's Retry button to re-run the detail effect.
  const [epoch, setEpoch] = useState(0);
  // Per repo (one RepoView per repo); a sha's details are immutable.
  const cache = useRef(new LruCache<string, CommitDetail>(200));

  useEffect(() => {
    setError(null);
    if (!selected || selected === WIP) {
      setDetail(null);
      return;
    }
    const hit = cache.current.get(selected);
    if (hit) {
      setDetail(hit);
      return;
    }
    let stale = false;
    setDetail(null);
    // Wait briefly so commits passed over during key-repeat are never requested.
    const timer = setTimeout(() => {
      api
        .commitDetail(repo, selected)
        .then((d) => {
          cache.current.set(selected, d);
          if (!stale) setDetail(d);
        })
        .catch((e) => {
          if (stale) return;
          const message = errorText(e);
          notify("error", message);
          // Without this the panel would say "Loading" forever: show the error with a retry.
          setError(message);
        });
    }, 60);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [repo, selected, epoch, notify]);
  const retry = useCallback(() => setEpoch((n) => n + 1), []);

  return { detail, error, retry };
}
