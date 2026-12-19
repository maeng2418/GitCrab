import { useEffect, useState } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { api } from "../api";
import { useDialogs } from "./Dialogs";
import { t } from "../i18n";
import { errorText } from "../errors";
import { joinEols, splitEols, type SplitText } from "../lineEndings";

interface Props {
  repo: string;
  path: string;
  onClose: () => void;
  /** The file was written: refresh the status and tell the user. */
  onSaved: () => void;
}

/** In-app editor for one work tree file ("Edit file"); ⌘S / ⌘Enter saves. */
export function FileEditDialog({ repo, path, onClose, onSaved }: Props) {
  const dialogs = useDialogs();
  const [text, setText] = useState<string | null>(null);
  // A textarea only knows "\n"; each line's own ending is put back on save.
  const [original, setOriginal] = useState<SplitText>({ text: "", eols: [] });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let stale = false;
    api
      .readWorkingFile(repo, path)
      .then((s) => {
        if (stale) return;
        const split = splitEols(s);
        setText(split.text);
        setOriginal(split);
      })
      .catch((e) => !stale && setError(errorText(e)));
    return () => {
      stale = true;
    };
  }, [repo, path]);

  const dirty = text !== null && text !== original.text;
  const save = async () => {
    if (text === null || saving || !dirty) return;
    setSaving(true);
    try {
      const saved = joinEols(original, text);
      await api.writeWorkingFile(repo, path, saved);
      setOriginal(splitEols(saved));
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  // Closing with unsaved edits asks first; the dialog queue puts the question on top.
  const close = async () => {
    if (dirty) {
      const ok = await dialogs.confirm({
        title: t("file.edit.confirm.close"),
        message: t("file.edit.help.close"),
        confirmLabel: t("file.edit.action.closeConfirm"),
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  };

  return (
    <Dialog open onClose={() => void close()} className="dialog-backdrop" aria-label={t("file.edit.aria.dialog")}>
      <DialogPanel className="dialog file-dialog edit-dialog">
        <h3>{t("file.edit.title", { path })}</h3>
        {error && <p className="dialog-error">{error}</p>}
        {text === null && !error && <div className="empty">{t("common.ui.status.loading")}</div>}
        {text !== null && (
          <textarea
            className="input mono edit-area"
            value={text}
            spellCheck={false}
            aria-label={t("file.edit.aria.content")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void save();
              } else if (e.key === "s" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void save();
              }
            }}
          />
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={() => void close()}>
            {t("common.ui.action.close")}
          </button>
          <button className="btn primary" disabled={!dirty || saving} onClick={() => void save()} title="⌘S">
            {t("common.ui.action.save")}
          </button>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
