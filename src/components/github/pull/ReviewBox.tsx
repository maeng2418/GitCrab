import { useState } from "react";
import { clsx } from "clsx";
import type { ReviewEvent } from "../../../github";
import { t } from "../../../i18n";
import { errorText } from "../shared";
import { REVIEW_LABEL } from "./labels";

/** The signed-in user's review: a comment and one of three verdicts, kept apart from merging. */
export function ReviewBox(p: { own: boolean; mine: string | null; onSubmit: (event: ReviewEvent, body: string) => Promise<unknown> }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState<ReviewEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: ReviewEvent) => {
    if (event !== "APPROVE" && !body.trim()) return setError(t("pull.reviewBox.error.bodyRequired"));
    setBusy(event);
    setError(null);
    try {
      await p.onSubmit(event, body.trim());
      setBody("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="gh-review" aria-label={t("pull.reviewBox.title")}>
      <div className="gh-review-head">
        <strong>{t("pull.reviewBox.title")}</strong>
        <span className={clsx("gh-verdict", p.mine?.toLowerCase())}>{p.mine ? t(REVIEW_LABEL[p.mine]) : t("pull.reviewBox.status.notSubmitted")}</span>
      </div>
      <textarea
        className="input"
        rows={3}
        value={body}
        placeholder={p.own ? t("pull.reviewBox.placeholder.body") : t("pull.reviewBox.placeholder.bodyOptional")}
        aria-label={t("pull.reviewBox.placeholder.body")}
        onChange={(e) => (setBody(e.target.value), setError(null))}
      />
      {error && (
        <div className="gh-error" role="alert">
          {error}
        </div>
      )}
      {/* GitHub does not let authors approve or request changes on their own pull request. */}
      {p.own ? (
        <button className="btn" disabled={!!busy} onClick={() => void submit("COMMENT")}>
          {busy === "COMMENT" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.comment")}
        </button>
      ) : (
        <>
          <button className="btn gh-approve" disabled={!!busy} onClick={() => void submit("APPROVE")}>
            {busy === "APPROVE" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.approve")}
          </button>
          <div className="gh-review-row">
            <button className="btn gh-request" disabled={!!busy} onClick={() => void submit("REQUEST_CHANGES")}>
              {busy === "REQUEST_CHANGES" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.requestChanges")}
            </button>
            <button className="btn" disabled={!!busy} onClick={() => void submit("COMMENT")}>
              {busy === "COMMENT" ? t("pull.reviewBox.status.submitting") : t("pull.reviewBox.action.commentOnly")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
