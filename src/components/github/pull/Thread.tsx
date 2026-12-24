import { useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import { hunkTail, type GhReviewComment } from "../../../github";
import { t } from "../../../i18n";
import { CommentCard, Composer } from "../shared";

export function Thread(p: {
  root: GhReviewComment;
  comments: GhReviewComment[];
  me: string;
  /** null when GitHub did not report the thread's state. */
  resolved: boolean | null;
  onReply: (body: string) => Promise<unknown>;
  onEdit: (id: number, body: string) => Promise<unknown>;
  onDelete: (id: number) => Promise<unknown>;
  onResolve?: () => void;
  onShowInFile: () => void;
}) {
  // A settled conversation folds to one row; an open one shows in full.
  const [open, setOpen] = useState(!p.resolved);
  const [replying, setReplying] = useState(false);
  useEffect(() => setOpen(!p.resolved), [p.resolved]);
  const lines = useMemo(() => hunkTail(p.root.diff_hunk), [p.root.diff_hunk]);
  const file = p.root.path.split("/").pop();
  const badge =
    p.resolved === null ? null : (
      <span className={clsx("gh-thread-state", p.resolved ? "resolved" : "open")}>{p.resolved ? t("pull.thread.status.resolved") : t("pull.thread.status.unresolved")}</span>
    );
  if (!open) {
    return (
      <button className="gh-thread-folded" aria-expanded={false} onClick={() => setOpen(true)}>
        <span aria-hidden>▸</span>
        {badge}
        <span className="mono gh-thread-file" title={p.root.path}>
          {file}
        </span>
        <span className="dim">
          {p.root.line ? `${t("pull.thread.label.line", { line: p.root.line })} · ` : ""}
          {t("pull.thread.status.commentCount", { n: p.comments.length })} · {p.root.user?.login ?? "ghost"}
        </span>
      </button>
    );
  }
  return (
    <div className={clsx("gh-thread", p.resolved === false && "open")}>
      <div className="gh-thread-path">
        {p.resolved && (
          <button className="gh-link" aria-expanded onClick={() => setOpen(false)} aria-label={t("pull.thread.aria.fold")}>
            ▾
          </button>
        )}
        {badge}
        <span className="mono gh-thread-file" title={p.root.path}>
          {p.root.path}
        </span>
        {p.root.line && <span className="dim">{t("pull.thread.label.line", { line: p.root.line })}</span>}
        <span className="spacer" />
        <button className="gh-link" onClick={p.onShowInFile}>
          {t("pull.thread.action.showInFile")}
        </button>
      </div>
      <div className="gh-hunk mono" aria-label={t("pull.thread.aria.code")}>
        {lines.map((l, i) => (
          <div key={i} className={l.kind}>
            <span className="gh-hunk-no">{l.newLine ?? l.oldLine}</span>
            <span className="gh-patch-mark" aria-hidden>
              {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
            </span>
            <span className="gh-hunk-text">{l.text || " "}</span>
          </div>
        ))}
      </div>
      {p.comments.map((c) => (
        <CommentCard
          key={c.id}
          bare
          login={c.user?.login ?? "ghost"}
          time={c.created_at}
          body={c.body}
          canEdit={c.user?.login === p.me}
          onEdit={(body) => p.onEdit(c.id, body)}
          onDelete={() => p.onDelete(c.id)}
        />
      ))}
      <div className="gh-thread-reply">
        {replying ? (
          <Composer
            placeholder={t("pull.thread.placeholder.reply")}
            submitLabel={t("pull.thread.action.reply")}
            rows={2}
            autoFocus
            onCancel={() => setReplying(false)}
            onSubmit={(body) => p.onReply(body).then(() => setReplying(false))}
          />
        ) : (
          <div className="gh-thread-actions">
            <button className="gh-reply-open" onClick={() => setReplying(true)}>
              {t("pull.thread.action.openReply")}
            </button>
            {p.onResolve && (
              <button className="btn" onClick={p.onResolve}>
                {p.resolved ? t("pull.thread.action.unresolve") : t("pull.thread.action.resolve")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
