import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { t } from "../i18n";

interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface PromptOptions {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  multiline?: boolean;
  /** Return an error message to keep the dialog open. */
  validate?: (value: string) => string | null;
}

interface Dialogs {
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  prompt: (o: PromptOptions) => Promise<string | null>;
}

type Pending = { kind: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void } | { kind: "prompt"; opts: PromptOptions; resolve: (v: string | null) => void };

const DialogContext = createContext<Dialogs | null>(null);

export function useDialogs(): Dialogs {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialogs must be used inside DialogProvider");
  return ctx;
}

function PromptBody({ opts, onDone }: { opts: PromptOptions; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(opts.initial ?? "");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const submit = () => {
    const err = opts.validate?.(value) ?? (value.trim() ? null : t("repo.dialog.error.empty"));
    if (err) return setError(err);
    onDone(value.trim());
  };
  const Field = opts.multiline ? "textarea" : "input";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3>{opts.title}</h3>
      {opts.label && <label className="dialog-label">{opts.label}</label>}
      <Field
        ref={inputRef}
        className="input"
        value={value}
        placeholder={opts.placeholder}
        rows={opts.multiline ? 4 : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (opts.multiline && e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
        }}
      />
      {error && <p className="dialog-error">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={() => onDone(null)}>
          {t("common.ui.action.cancel")}
        </button>
        <button type="submit" className="btn primary">
          {opts.confirmLabel ?? t("common.ui.action.ok")}
        </button>
      </div>
    </form>
  );
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ kind: "confirm", opts, resolve })), []);
  const prompt = useCallback((opts: PromptOptions) => new Promise<string | null>((resolve) => setPending({ kind: "prompt", opts, resolve })), []);

  const finish = (v: boolean | string | null) => {
    if (!pending) return;
    if (pending.kind === "confirm") pending.resolve(Boolean(v));
    else pending.resolve(typeof v === "string" ? v : null);
    setPending(null);
  };

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        finish(pending.kind === "confirm" ? false : null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {children}
      {pending && (
        <div className="dialog-backdrop" onMouseDown={() => finish(pending.kind === "confirm" ? false : null)}>
          <div className="dialog" role="dialog" aria-modal onMouseDown={(e) => e.stopPropagation()}>
            {pending.kind === "prompt" ? (
              <PromptBody opts={pending.opts} onDone={finish} />
            ) : (
              <>
                <h3>{pending.opts.title}</h3>
                {pending.opts.message && <p className="dialog-message">{pending.opts.message}</p>}
                <div className="dialog-actions">
                  <button className="btn" onClick={() => finish(false)}>
                    {t("common.ui.action.cancel")}
                  </button>
                  <button className={clsx("btn", pending.opts.danger ? "danger" : "primary")} autoFocus onClick={() => finish(true)}>
                    {pending.opts.confirmLabel ?? t("common.ui.action.ok")}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </DialogContext.Provider>
  );
}
