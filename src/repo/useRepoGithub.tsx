import { useCallback, useEffect, useMemo, useState } from "react";
import { GithubNav, type GhRoute } from "../components/github/GithubPanel";
import { canonicalRepo, githubRepo, type Gh } from "../github";
import { isOverlayOpen } from "../overlayGuard";

/** The repository on GitHub, if it has one, and its open screen. GitHub screens (pull requests,
 * issues, Actions) replace the graph while a route is set. */
export function useRepoGithub({ repo, active, account }: { repo: string; active: boolean; account: string | null }) {
  const [slug, setSlug] = useState<[string, string] | null>(null);
  const [route, setRoute] = useState<GhRoute | null>(null);
  // Bumped when a remote is connected, so the GitHub area appears without reopening the tab.
  const [lookups, setLookups] = useState(0);
  const redetect = useCallback(() => setLookups((n) => n + 1), []);
  useEffect(() => {
    let stale = false;
    githubRepo(repo)
      .then((s) => !stale && setSlug(s))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [repo, lookups]);
  // The remote URL may predate a rename; ask GitHub for the current name before using it.
  const [canonical, setCanonical] = useState<{ from: string; slug: [string, string] } | null>(null);
  const slugKey = slug ? `${slug[0]}/${slug[1]}@${account ?? ""}` : "";
  useEffect(() => {
    if (!slug) return;
    let stale = false;
    canonicalRepo({ owner: slug[0], name: slug[1], account: account })
      .then((current) => !stale && setCanonical({ from: slugKey, slug: current }))
      .catch(() => {});
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugKey]);
  const resolved = canonical?.from === slugKey ? canonical.slug : slug;
  const [ghOwner, ghName] = resolved ?? ["", ""];
  const gh = useMemo<Gh | null>(() => (ghOwner ? { owner: ghOwner, name: ghName, account: account } : null), [ghOwner, ghName, account]);
  // Stable element: the left panel is memoised and must not re-render on every graph update.
  const nav = useMemo(() => (gh ? <GithubNav gh={gh} route={route} onRoute={setRoute} /> : undefined), [gh, route]);
  useEffect(() => {
    if (!route || !active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // Escape inside a field belongs to that field; the top overlay (Preferences included) closes itself.
      if (e.key === "Escape" && !isOverlayOpen() && !el?.closest("input, textarea, select")) setRoute(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [route, active]);

  return { gh, route, setRoute, nav, redetect };
}
