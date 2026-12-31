import { useState } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { clsx } from "clsx";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { errorText } from "../errors";
import { t } from "../i18n";
import { useAct } from "./github/useAct";
import { BranchIcon, RemoteIcon } from "./icons";

/** The folder name as a GitHub repository name; empty when nothing usable is left of it. */
export function suggestRepoName(folder: string): string {
  const name = folder.replace(/[^A-Za-z0-9._-]+/g, "-");
  return /[A-Za-z0-9]/.test(name) ? name : "";
}

const validName = (name: string) => /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== "." && name !== "..";

interface Props {
  repo: string;
  /** The active profile's GitHub account; null = gh's active account. */
  account: string | null;
  /** A push follows once connected: the buttons say so. */
  push: boolean;
  onCancel: () => void;
  onDone: () => void;
}

/** Gives a repository without a remote its origin: a new GitHub repository, or an existing URL. */
export function RemoteDialog({ repo, account, push, onCancel, onDone }: Props) {
  const folder = repo.split("/").pop() ?? repo;
  const { run, busy, error, reset } = useAct({ onSuccess: onDone, keepBusyOnSuccess: true });
  const [source, setSource] = useState<"github" | "url">("github");
  const [name, setName] = useState(() => suggestRepoName(folder));
  // "" = the account itself, otherwise an organisation.
  const [org, setOrg] = useState("");
  const [isPrivate, setPrivate] = useState(true);
  const [url, setUrl] = useState("");
  const github = source === "github";
  const owners = useQuery({
    queryKey: ["githubOwners", account],
    queryFn: () => api.githubOwners(account),
    enabled: github,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const repoName = name.trim();
  const ready = !busy && (github ? !!owners.data && validName(repoName) : !!url.trim());

  const submitLabel = github
    ? push
      ? t("repo.remoteDialog.action.createPush")
      : t("repo.remoteDialog.action.create")
    : push
      ? t("repo.remoteDialog.action.connectPush")
      : t("repo.remoteDialog.action.connect");

  return (
    <Dialog open onClose={() => !busy && onCancel()} className="dialog-backdrop">
      <DialogPanel
        as="form"
        className="dialog newrepo-dialog"
        aria-label={t("repo.remoteDialog.title", { repo: folder })}
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          if (ready) void run(() => (github ? api.createGithubRemote(repo, account, org || null, repoName, isPrivate) : api.addRemote(repo, url.trim())));
        }}
      >
        <h3>{t("repo.remoteDialog.title", { repo: folder })}</h3>
        <p className="dialog-message">{t("repo.remoteDialog.help")}</p>
        <div className="clone-sources" role="tablist" aria-label={t("repo.remoteDialog.aria.tabs")}>
          {(["github", "url"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={source === id}
              className={clsx("clone-source", source === id && "on")}
              disabled={busy}
              onClick={() => {
                setSource(id);
                reset();
              }}
            >
              {id === "github" ? <BranchIcon size={14} /> : <RemoteIcon size={14} />}
              {id === "github" ? t("repo.remoteDialog.option.github") : t("repo.remoteDialog.option.url")}
            </button>
          ))}
        </div>
        {github ? (
          <>
            <label className="newrepo-field">
              <span>{t("repo.remoteDialog.label.owner")}</span>
              <select className="input" value={org} onChange={(e) => setOrg(e.target.value)} disabled={busy || !owners.data}>
                <option value="">{owners.data?.login ?? (owners.isFetching ? t("repo.remoteDialog.status.loading") : (account ?? ""))}</option>
                {owners.data?.orgs.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
            <label className="newrepo-field">
              <span>{t("repo.remoteDialog.label.name")}</span>
              <input className="input mono" data-autofocus autoComplete="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
            </label>
            {repoName && !validName(repoName) && <p className="dialog-error">{t("repo.remoteDialog.error.name")}</p>}
            <label className="check">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} disabled={busy} />
              {t("repo.remoteDialog.label.private")}
            </label>
            {owners.error && !owners.isFetching && <p className="dialog-error">{errorText(owners.error)}</p>}
          </>
        ) : (
          <label className="newrepo-field">
            <span>URL</span>
            <input
              className="input mono"
              data-autofocus
              autoComplete="off"
              spellCheck={false}
              placeholder={t("newRepo.url.placeholder")}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={busy}
            />
          </label>
        )}
        {error && <p className="dialog-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            {t("common.ui.action.cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={!ready}>
            {busy ? t("repo.remoteDialog.status.working") : submitLabel}
          </button>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
