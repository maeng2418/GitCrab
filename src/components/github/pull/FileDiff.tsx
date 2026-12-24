import { useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { parsePatch, type GhFile } from "../../../github";
import { t } from "../../../i18n";
import { Composer } from "../shared";

export function FileDiff(p: {
  file: GhFile;
  /** Omitted for a read-only diff (a single commit). */ onComment?: (line: number, side: "LEFT" | "RIGHT", body: string) => Promise<unknown>;
  /** Line to bring into view (from "파일에서 보기"); 0 means the file itself. */ focusLine?: number | null;
  focusSide?: "LEFT" | "RIGHT";
  focusKey?: number;
}) {
  const lines = useMemo(() => (p.file.patch ? parsePatch(p.file.patch) : []), [p.file.patch]);
  const [at, setAt] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // A comment on a removed line counts in the old file; otherwise the new file's numbering applies.
  const byNew = lines.findIndex((l) => l.newLine === p.focusLine);
  const byOld = lines.findIndex((l) => l.kind === "del" && l.oldLine === p.focusLine);
  const focused = !p.focusLine ? -1 : p.focusSide === "LEFT" ? (byOld >= 0 ? byOld : byNew) : byNew >= 0 ? byNew : byOld;
  useEffect(() => {
    if (p.focusLine === null || p.focusLine === undefined) return;
    const row = rootRef.current?.querySelector<HTMLElement>(".gh-patch-line.focused");
    (row ?? rootRef.current)?.scrollIntoView({ block: row ? "center" : "start" });
  }, [p.focusLine, p.focusKey]);
  return (
    <div className="gh-file" ref={rootRef}>
      <div className="gh-file-head">
        <span className="mono">{p.file.filename}</span>
        <span className="gh-add">+{p.file.additions}</span>
        <span className="gh-del">−{p.file.deletions}</span>
      </div>
      {!p.file.patch && <div className="gh-empty dim">{t("pull.fileDiff.empty")}</div>}
      <div className="gh-patch mono">
        {lines.map((l, i) => (
          <div key={i}>
            <div className={clsx("gh-patch-line", l.kind, i === focused && "focused")}>
              {l.kind === "hunk" ? (
                <span className="gh-patch-gutter" />
              ) : !p.onComment ? (
                <span className="gh-patch-gutter">
                  <span>{l.oldLine ?? ""}</span>
                  <span>{l.newLine ?? ""}</span>
                </span>
              ) : (
                <button
                  className="gh-patch-gutter"
                  title={t("pull.fileDiff.tooltip.comment")}
                  aria-label={t("pull.fileDiff.aria.comment", { line: l.newLine ?? l.oldLine ?? "" })}
                  onClick={() => setAt(at === i ? null : i)}
                >
                  <span>{l.oldLine ?? ""}</span>
                  <span>{l.newLine ?? ""}</span>
                </button>
              )}
              <span className="gh-patch-mark" aria-hidden>
                {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
              </span>
              <span className="gh-patch-text">{l.text}</span>
            </div>
            {at === i && p.onComment && (
              <div className="gh-patch-compose">
                <Composer
                  placeholder={t("pull.fileDiff.placeholder.comment")}
                  submitLabel={t("pull.fileDiff.action.comment")}
                  rows={2}
                  autoFocus
                  onCancel={() => setAt(null)}
                  onSubmit={(body) => p.onComment!((l.kind === "del" ? l.oldLine : l.newLine)!, l.kind === "del" ? "LEFT" : "RIGHT", body).then(() => setAt(null))}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
