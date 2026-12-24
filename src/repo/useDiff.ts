import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { nextDiffState, sameDiffTarget } from "../diffState";
import { errorText } from "../errors";
import { LruCache } from "../lruCache";
import type { DiffTarget, FileDiff, Status } from "../types";
import type { Notify } from "./useToasts";

interface Options {
  repo: string;
  active: boolean;
  status: Status | null;
  notify: Notify;
}

/** The open file and its diff, kept in step with the index and the disk. */
export function useDiff({ repo, active, status, notify }: Options) {
  const [target, setTarget] = useState<DiffTarget | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whole file around the changes (the default), or only a few lines of context. Kept across diffs and restarts.
  const [full, applyFull] = useState(() => localStorage.getItem("gitcrab.diffRange") !== "changes");
  // Bumped to refetch the working-tree diff; commit diffs only refetch when the target changes.
  const [epoch, setEpoch] = useState(0);
  const targetRef = useRef<DiffTarget | null>(null);
  targetRef.current = target;
  // The target whose diff is on screen; a different target clears the panel before its request.
  const shown = useRef<DiffTarget | null>(null);
  // Per repo (one RepoView per repo); a sha's per-file diff is immutable.
  const cache = useRef(new LruCache<string, FileDiff>(30));

  const setFull = useCallback((next: boolean) => {
    localStorage.setItem("gitcrab.diffRange", next ? "full" : "changes");
    applyFull(next);
  }, []);

  /** Call in the same batch as a new status. */
  const statusApplied = useCallback(() => {
    if (targetRef.current?.kind !== "working") return;
    setEpoch((n) => n + 1);
    // Same batch as the epoch bump: the refetch effect runs after paint, and until then the old
    // hunks must not be clickable (their indexes no longer match the index file).
    setLoading(true);
  }, []);

  // The working diff can change on disk without the status changing; refetch it when the window regains focus.
  useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      if (targetRef.current?.kind === "working") setEpoch((n) => n + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active]);

  // Diff for the open file; working diffs refetch on epoch so hunks match the index.
  useEffect(() => {
    setError(null);
    if (!target) {
      shown.current = null;
      setDiff(null);
      return;
    }
    // Conflicted files open in the conflict editor, which reads the file itself.
    if (target.kind === "working" && target.file.status === "U") {
      shown.current = null;
      setDiff(null);
      setLoading(false);
      return;
    }
    // A different target starts empty: if its load fails, the previous file's hunks must not
    // stay under the new header. A refetch of the same target (epoch, full range) keeps them.
    const prev = shown.current;
    const same = sameDiffTarget(prev, target);
    if (!same) setDiff(null);
    shown.current = target;
    // A commit's per-file diff never changes for a given sha; working-tree diffs and whole-file views
    // (status "", full file contents) are never cached.
    const cacheKey = target.kind === "commit" && target.file.status !== "" ? `${target.sha}\n${target.file.path}\n${target.file.status}\n${full ? "full" : ""}` : null;
    const hit = cacheKey !== null ? cache.current.get(cacheKey) : undefined;
    if (hit) {
      setDiff(hit);
      setLoading(false);
      return;
    }
    let stale = false;
    setLoading(true);
    const req =
      target.kind === "working"
        ? api.workingDiff(repo, target.file.path, target.staged, target.file.status === "?", full)
        : target.file.status === ""
          ? api.fileAt(repo, target.sha, target.file.path)
          : api.commitDiff(repo, target.sha, target.file.path, target.file.origPath, full);
    req
      .then((d) => {
        if (cacheKey !== null) cache.current.set(cacheKey, d);
        if (!stale) setDiff(d);
      })
      .catch((e) => {
        if (stale) return;
        const message = errorText(e);
        notify("error", message);
        setDiff((cur) => nextDiffState(prev, target, { ok: false }, cur));
        // A failed load of a new target leaves an empty panel: say why in place.
        if (!same) setError(message);
      })
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [repo, target, epoch, full, notify]);

  // When staging moves a file between lists, follow it or close the diff.
  useEffect(() => {
    if (!status || target?.kind !== "working") return;
    const { file, staged } = target;
    // A conflicted file is in neither list until it is resolved.
    const conflicted = status.conflicted.find((x) => x.path === file.path);
    if (conflicted) {
      if (file.status !== "U" || staged) setTarget({ kind: "working", file: conflicted, staged: false });
      return;
    }
    const here = (staged ? status.staged : status.unstaged).find((x) => x.path === file.path);
    if (here) {
      if (here.status !== file.status) setTarget({ kind: "working", file: here, staged });
      return;
    }
    const other = (staged ? status.unstaged : status.staged).find((x) => x.path === file.path);
    setTarget(other ? { kind: "working", file: other, staged: !staged } : null);
  }, [status, target]);

  return { target, setTarget, diff, loading, error, full, setFull, epoch, statusApplied };
}
