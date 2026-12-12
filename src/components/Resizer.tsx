import { useEffect, useRef } from "react";
import { clsx } from "clsx";
import { t } from "../i18n";

interface Props {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Double-click restores this width. */
  onReset?: () => void;
  /** The handle sits on the left edge of what it resizes (dragging left grows it). */
  invert?: boolean;
  className?: string;
  label: string;
  /** "y" resizes a height with a horizontal bar (default "x"). */
  axis?: "x" | "y";
}

/** Drag handle that resizes a panel or column (horizontally by default). */
export function Resizer({ value, min, max, onChange, onReset, invert, className, label, axis = "x" }: Props) {
  const drag = useRef<{ x: number; start: number } | null>(null);
  const pos = (e: { clientX: number; clientY: number }) => (axis === "y" ? e.clientY : e.clientX);

  // Pointer moves only record the latest value; onChange fires at most once per animation frame.
  const pending = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const cancelFrame = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  const deliver = () => {
    const value = pending.current;
    pending.current = null;
    if (value !== null) onChangeRef.current(value);
  };
  useEffect(() => cancelFrame, []);

  return (
    <div
      className={clsx("resizer", axis === "y" && "resizer-y", className)}
      role="separator"
      aria-orientation={axis === "y" ? "horizontal" : "vertical"}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      title={t("graph.resizer.tooltip.hint", { label })}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: pos(e), start: value };
        document.body.classList.add(axis === "y" ? "resizing-y" : "resizing");
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = (pos(e) - drag.current.x) * (invert ? -1 : 1);
        pending.current = Math.round(Math.min(max, Math.max(min, drag.current.start + dx)));
        if (frame.current === null) {
          frame.current = requestAnimationFrame(() => {
            frame.current = null;
            deliver();
          });
        }
      }}
      onPointerUp={() => {
        cancelFrame();
        // Commit the last pointer position even if no frame ran since.
        deliver();
        drag.current = null;
        document.body.classList.remove("resizing", "resizing-y");
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onReset?.();
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const [less, more] = axis === "y" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
        const dir = e.key === less ? -1 : e.key === more ? 1 : 0;
        if (!dir) return;
        e.preventDefault();
        onChange(Math.min(max, Math.max(min, value + dir * step * (invert ? -1 : 1))));
      }}
    />
  );
}
