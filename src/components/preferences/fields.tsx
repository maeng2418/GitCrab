import { useEffect, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { usePrefs, type Prefs } from "../../prefs";

export function Field({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="pref-field">
      <div className="pref-label">{label}</div>
      <div className="pref-control">
        {children}
        {help && <p className="pref-help">{help}</p>}
      </div>
    </div>
  );
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/** Text input that commits on blur/Enter so git config is not rewritten per keystroke. */
export function CommitInput({ value, placeholder, onCommit, mono }: { value: string; placeholder?: string; onCommit: (v: string) => void; mono?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className={clsx("input", mono && "mono")}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
    />
  );
}

/** Number input that commits on blur/Enter, like CommitInput above: clamping per keystroke
 * made most values untypable (typing "5" toward 5000 jumped to the minimum at once). */
export function NumberInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    // Empty or non-numeric: back to the stored value, nothing committed.
    if (draft.trim() === "" || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, Math.round(n)));
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };
  return (
    <input
      type="number"
      className="input num"
      value={draft}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

/** The preferences, and a setter for one of them to hand to an input. */
export function usePrefSetter() {
  const { prefs, update } = usePrefs();
  const set =
    <K extends keyof Prefs>(key: K) =>
    (v: Prefs[K]) =>
      update({ [key]: v } as Partial<Prefs>);
  return { prefs, update, set };
}
