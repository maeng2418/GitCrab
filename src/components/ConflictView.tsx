import { memo, useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { api } from "../api";
import { markerLabel, parseConflicts, pickSide, serializeConflicts, unresolvedCount, type ConflictDoc, type ConflictSegment, type Segment, type Side } from "../conflict";
import { usePrefs } from "../prefs";
import type { FileChange } from "../types";
import { useEvent } from "../useEvent";
import { FileStatusIcon } from "./DiffStats";
import { t } from "../i18n";
import { errorText } from "../errors";

/** Unchanged lines shown on each side of a conflict; the rest is folded. */
const CONTEXT = 3;
/** Typing is saved this long after the last key. */
const TYPING_DELAY = 500;

const rowsFor = (text: string) => Math.max(1, text.split("\n").length);

function Code({ lines, tone }: { lines: string[]; tone?: "ours" | "theirs" }) {
  return <pre className={clsx("conflict-code mono", tone)}>{lines.length > 0 ? lines.join("\n") : " "}</pre>;
}

/** Unchanged text between conflicts: a few lines of context, the rest behind a button. */
function TextBlock({ lines, before, after, open, onOpen }: { lines: string[]; before: boolean; after: boolean; open: boolean; onOpen: () => void }) {
  const head = before ? CONTEXT : 0;
  const tail = after ? CONTEXT : 0;
  if (open || lines.length <= head + tail + 1) return <Code lines={lines} />;
  return (
    <>
      {head > 0 && <Code lines={lines.slice(0, head)} />}
      <button className="link conflict-fold" onClick={onOpen}>
        {t("diff.conflict.action.showHidden", { n: (lines.length - head - tail).toLocaleString() })}
      </button>
      {tail > 0 && <Code lines={lines.slice(-tail)} />}
    </>
  );
}

function ConflictBlock({
  conflict,
  index,
  total,
  onPick,
  onEdit,
  onUndo,
}: {
  conflict: ConflictSegment;
  index: number;
  total: number;
  onPick: (side: Side) => void;
  onEdit: (text: string) => void;
  onUndo: () => void;
}) {
  const title = t("diff.conflict.title.block", { i: index + 1, n: total });
  if (conflict.resolved !== null) {
    return (
      <section className="conflict-block resolved">
        <div className="conflict-head">
          <span>{title}</span>
          <span className="conflict-note">{t("diff.conflict.status.resolved")}</span>
          <span className="spacer" />
          <button className="btn small" onClick={onUndo}>
            {t("diff.conflict.action.undo")}
          </button>
        </div>
        <textarea
          className="conflict-edit mono"
          spellCheck={false}
          rows={rowsFor(conflict.resolved)}
          value={conflict.resolved}
          onChange={(e) => onEdit(e.target.value)}
          aria-label={t("diff.conflict.aria.resolution", { i: index + 1 })}
        />
      </section>
    );
  }
  return (
    <section className="conflict-block">
      <div className="conflict-head">
        <span>{title}</span>
        <span className="spacer" />
        <button className="btn small" onClick={() => onPick("ours")}>
          {t("diff.conflict.action.useOurs")}
        </button>
        <button className="btn small" onClick={() => onPick("theirs")}>
          {t("diff.conflict.action.useTheirs")}
        </button>
        <button className="btn small" onClick={() => onPick("both")}>
          {t("diff.conflict.action.useBoth")}
        </button>
      </div>
      <div className="conflict-label ours">
        {t("diff.conflict.label.ours")}
        <span className="mono">{markerLabel(conflict.startMarker)}</span>
      </div>
      <Code lines={conflict.ours} tone="ours" />
      <div className="conflict-label theirs">
        {t("diff.conflict.label.theirs")}
        <span className="mono">{markerLabel(conflict.endMarker)}</span>
      </div>
      <Code lines={conflict.theirs} tone="theirs" />
    </section>
  );
}

interface Props {
  repo: string;
  file: FileChange;
  /** Bumped when the work tree may have changed; the file is read again unless an edit is waiting to be saved. */
  epoch: number;
  busy: boolean;
  onClose: () => void;
  /** Stages the file. Called after the pending edit is on disk. */
  onResolved: () => void;
  onMergeTool: () => void;
  /** Asks for confirmation; resolves true when the user agreed. */
  onConfirmRestore: () => Promise<boolean>;
  onError: (message: string) => void;
}

/**
 * Editor for a conflicted file: pick a side per conflict or type the result. Every change is
 * written to the work tree file at once, so closing the view never loses work.
 */
export const ConflictView = memo(function ConflictView({ repo, file, epoch, busy, onClose, onResolved, onMergeTool, onConfirmRestore, onError }: Props) {
  const { prefs } = usePrefs();
  const path = file.path;
  const [doc, setDoc] = useState<ConflictDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Whole-file text while editing directly (always "\n" line ends); null in the block view.
  const [raw, setRaw] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [reload, setReload] = useState(0);
  // The file text as last read from or written to disk.
  const onDisk = useRef<string | null>(null);
  const pending = useRef<{ text: string; timer: number } | null>(null);
  // Whether the last write succeeded; a failed write keeps the chain alive for the next one.
  const writes = useRef<Promise<boolean>>(Promise.resolve(true));
  const writeSeq = useRef(0);

  const flush = useEvent((): Promise<boolean> => {
    const p = pending.current;
    if (!p) return writes.current;
    window.clearTimeout(p.timer);
    pending.current = null;
    const text = p.text;
    const seq = ++writeSeq.current;
    writes.current = writes.current.then(() =>
      api.writeWorkingFile(repo, path, text).then(
        () => {
          // Recorded only once the text is really on disk, so a reload can trust it.
          onDisk.current = text;
          return true;
        },
        (e) => {
          onError(errorText(e));
          // The edit never reached disk: keep it pending (no timer) so reloads leave it alone
          // and the next change or explicit action retries the write. A newer edit — still
          // queued, or written after this one — supersedes it.
          if (!pending.current && writeSeq.current === seq) pending.current = { text, timer: 0 };
          return false;
        },
      ),
    );
    return writes.current;
  });
  const save = (text: string, delay: number) => {
    if (pending.current) window.clearTimeout(pending.current.timer);
    pending.current = { text, timer: window.setTimeout(() => void flush(), delay) };
  };
  // The parent keys this view by path, so unmounting covers both closing and switching files.
  useEffect(() => () => void flush(), [flush]);

  useEffect(() => {
    if (pending.current) return;
    let stale = false;
    api
      .readWorkingFile(repo, path)
      .then((text) => {
        if (stale || pending.current || text === onDisk.current) return;
        onDisk.current = text;
        const next = parseConflicts(text);
        setDoc(next);
        setError(null);
        setOpened(new Set());
        // Nothing to pick from: show the file itself.
        setRaw(next.segments.some((s) => s.kind === "conflict") ? null : serializeConflicts(next.segments, "\n"));
      })
      .catch((e) => {
        if (!stale && onDisk.current === null) setError(errorText(e));
      });
    return () => {
      stale = true;
    };
  }, [repo, path, epoch, reload]);

  const segments = doc?.segments;
  const remaining = useMemo(() => (raw !== null ? unresolvedCount(parseConflicts(raw).segments) : segments ? unresolvedCount(segments) : 0), [raw, segments]);
  const total = useMemo(() => segments?.filter((s) => s.kind === "conflict").length ?? 0, [segments]);

  const update = (i: number, resolved: string | null, delay = 0) => {
    if (!doc) return;
    const next: Segment[] = doc.segments.map((s, si) => (si === i && s.kind === "conflict" ? { ...s, resolved } : s));
    setDoc({ ...doc, segments: next });
    save(serializeConflicts(next, doc.eol), delay);
  };
  const editRaw = (text: string) => {
    if (!doc) return;
    setRaw(text);
    save(text.split("\n").join(doc.eol), TYPING_DELAY);
  };
  const toggleRaw = () => {
    if (!doc) return;
    if (raw === null) setRaw(serializeConflicts(doc.segments, "\n"));
    else {
      setDoc({ eol: doc.eol, segments: parseConflicts(raw).segments });
      setOpened(new Set());
      setRaw(null);
    }
  };
  const restore = async () => {
    if (!(await onConfirmRestore())) return;
    // A failed save must not be followed by an action that stages or overwrites the file.
    if (!(await flush())) return;
    try {
      await api.restoreConflict(repo, path);
      setReload((n) => n + 1);
    } catch (e) {
      onError(errorText(e));
    }
  };
  const resolve = async () => {
    if (await flush()) onResolved();
  };

  let conflictNo = 0;
  const last = (segments?.length ?? 0) - 1;
  return (
    <div className="diff conflict-view">
      <div className="diff-header">
        <FileStatusIcon status={file.status} />
        <span className="mono diff-path" title={path}>
          {path}
        </span>
        {doc && (
          <span className={clsx("diff-scope", remaining > 0 && "conflict-left")}>
            {remaining > 0 ? t("diff.conflict.status.remaining", { n: remaining }) : t("diff.conflict.status.noneLeft")}
          </span>
        )}
        <span className="spacer" />
        {doc && (
          <>
            <button
              className={clsx("btn small", raw !== null && "on")}
              aria-pressed={raw !== null}
              // Without a conflict block there is nothing but the text to show.
              disabled={raw !== null && !parseConflicts(raw).segments.some((s) => s.kind === "conflict")}
              onClick={toggleRaw}
              title={t("diff.conflict.tooltip.editRaw")}
            >
              {t("diff.conflict.action.editRaw")}
            </button>
            <button className="btn small" disabled={busy} onClick={() => void restore()} title={t("diff.conflict.tooltip.restore")}>
              {t("diff.conflict.action.restore")}
            </button>
          </>
        )}
        <button className="btn small" disabled={busy} onClick={onMergeTool}>
          {t("commit.staging.action.mergeTool")}
        </button>
        <button className="btn primary" disabled={busy || !doc || remaining > 0} onClick={() => void resolve()} title={t("diff.conflict.tooltip.markResolved")}>
          {t("diff.conflict.action.markResolved")}
        </button>
        <button className="btn ghost" onClick={onClose} title={t("diff.header.tooltip.close")}>
          ✕
        </button>
      </div>
      <div className={clsx("diff-body conflict-body", !prefs.wordWrap && "nowrap")} style={{ fontSize: prefs.diffFontSize, tabSize: prefs.tabSize }}>
        {error && <div className="empty">{error}</div>}
        {!error && !doc && <div className="empty">{t("common.ui.status.loading")}</div>}
        {doc && raw !== null && (
          <>
            <p className="hint">{remaining > 0 ? t("diff.conflict.help.raw") : t("diff.conflict.help.noMarkers")}</p>
            <textarea
              className="conflict-edit whole mono"
              spellCheck={false}
              rows={rowsFor(raw)}
              value={raw}
              onChange={(e) => editRaw(e.target.value)}
              aria-label={t("diff.conflict.aria.file")}
            />
          </>
        )}
        {doc &&
          raw === null &&
          doc.segments.map((s, i) => {
            if (s.kind === "conflict") {
              const no = conflictNo++;
              return (
                <ConflictBlock
                  key={i}
                  conflict={s}
                  index={no}
                  total={total}
                  onPick={(side) => update(i, pickSide(s, side))}
                  onEdit={(text) => update(i, text, TYPING_DELAY)}
                  onUndo={() => update(i, null)}
                />
              );
            }
            // The last line of the file is the empty one after its final newline.
            const lines = i === last && s.lines[s.lines.length - 1] === "" ? s.lines.slice(0, -1) : s.lines;
            if (lines.length === 0) return null;
            return <TextBlock key={i} lines={lines} before={i > 0} after={i < last} open={opened.has(i)} onOpen={() => setOpened((o) => new Set(o).add(i))} />;
          })}
      </div>
    </div>
  );
});
