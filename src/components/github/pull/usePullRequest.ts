import type { GithubApi } from "../../../github";
import { useLoad } from "../shared";

export type PullTab = "talk" | "commits" | "files" | "checks";

/** Everything the pull request screen loads. The files and commits wait for their tab. */
export function usePullRequest({ api, number, tab, onChanged }: { api: GithubApi; number: number; tab: PullTab; onChanged: () => void }) {
  const pull = useLoad(() => api.pull(number), ["pull", number]);
  const talk = useLoad(async () => {
    const [comments, reviews, reviewComments, threads, decision] = await Promise.all([
      api.comments(number),
      api.reviews(number),
      api.reviewComments(number),
      api.threads(number).catch(() => []),
      api.reviewDecision(number).catch(() => null),
    ]);
    return { comments, reviews, reviewComments, threads, decision };
  }, ["talk", number]);
  const sha = pull.data?.head.sha;
  const checks = useLoad(() => api.checks(sha!), ["checks", sha], { enabled: !!sha });
  const files = useLoad(() => api.pullFiles(number), ["files", number], { enabled: tab === "files" });
  const commits = useLoad(() => api.pullCommits(number), ["commits", number], { enabled: tab === "commits" });
  const repoInfo = useLoad(() => api.repo(), ["repo"]);
  const reloadAll = () => {
    pull.reload();
    talk.reload();
    onChanged();
  };

  return { pull, talk, checks, files, commits, repoInfo, reloadAll };
}

export type PullRequest = ReturnType<typeof usePullRequest>;
