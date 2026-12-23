import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { clsx } from "clsx";
import { t } from "../i18n";

interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  danger?: boolean;
  /** Focus Cancel instead of the confirm button: for a dialog that opens on its own, where a stray Enter must not confirm. */
  defaultCancel?: boolean;
}

interface PromptOptions {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  multiline?: boolean;
  /** Lets an empty value through (an optional field); it resolves to "". */
  allowEmpty?: boolean;
  /** Return an error message to keep the dialog open. */
  validate?: (value: string) => string | null;
}

export interface Dialogs {
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  prompt: (o: PromptOptions) => Promise<string | null>;
}

type Pending = { id: number } & (
  { kind: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void } | { kind: "prompt"; opts: PromptOptions; resolve: (v: string | null) => void }
);

const DialogContext = createContext<Dialogs | null>(null);

export function useDialogs(): Dialogs {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialogs must be used inside DialogProvider");
  return ctx;
}

function PromptBody({ opts, onDone, inputRef }: { opts: PromptOptions; onDone: (v: string | null) => void; inputRef: RefObject<(HTMLInputElement & HTMLTextAreaElement) | null> }) {
  const [value, setValue] = useState(opts.initial ?? "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [inputRef]);
  const submit = () => {
    const err = opts.validate?.(value) ?? (opts.allowEmpty || value.trim() ? null : t("repo.dialog.error.empty"));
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
  // A queue, not a single slot: a dialog that opens on its own (a rejected push asking to
  // force) waits behind the one the user is in, instead of replacing it under their hands.
  const [queue, setQueue] = useState<Pending[]>([]);
  const pending = queue[0] ?? null;
  const nextId = useRef(0);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        const id = nextId.current++;
        setQueue((q) => [...q, { id, kind: "confirm", opts, resolve }]);
      }),
    [],
  );
  const prompt = useCallback(
    (opts: PromptOptions) =>
      new Promise<string | null>((resolve) => {
        const id = nextId.current++;
        setQueue((q) => [...q, { id, kind: "prompt", opts, resolve }]);
      }),
    [],
  );

  const finish = (v: boolean | string | null) => {
    if (!pending) return;
    if (pending.kind === "confirm") pending.resolve(Boolean(v));
    else pending.resolve(typeof v === "string" ? v : null);
    setQueue((q) => q.filter((d) => d.id !== pending.id));
  };
  const cancel = () => finish(pending?.kind === "confirm" ? false : null);

  // Stable identity: consumers list `dialogs` in hook deps, so a fresh literal here would
  // regenerate their callbacks on every dialog open/close.
  const value = useMemo(() => ({ confirm, prompt }), [confirm, prompt]);

  return (
    <DialogContext.Provider value={value}>
      {children}
      {pending && (
        <Dialog
          // Keyed so the next queued dialog starts fresh: its own focus target and input state.
          key={pending.id}
          open
          onClose={cancel}
          className="dialog-backdrop"
          initialFocus={pending.kind === "prompt" ? inputRef : pending.opts.defaultCancel ? cancelRef : confirmRef}
        >
          <DialogPanel className="dialog">
            {pending.kind === "prompt" ? (
              <PromptBody opts={pending.opts} onDone={finish} inputRef={inputRef} />
            ) : (
              <>
                <h3>{pending.opts.title}</h3>
                {pending.opts.message && <p className="dialog-message">{pending.opts.message}</p>}
                <div className="dialog-actions">
                  <button ref={cancelRef} className="btn" onClick={() => finish(false)}>
                    {t("common.ui.action.cancel")}
                  </button>
                  <button ref={confirmRef} className={clsx("btn", pending.opts.danger ? "danger" : "primary")} onClick={() => finish(true)}>
                    {pending.opts.confirmLabel ?? t("common.ui.action.ok")}
                  </button>
                </div>
              </>
            )}
          </DialogPanel>
        </Dialog>
      )}
    </DialogContext.Provider>
  );
}
