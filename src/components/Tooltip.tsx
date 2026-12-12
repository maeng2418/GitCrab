import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";

const SHOW_DELAY = 450;
/** After one tooltip closes, neighbours open instantly for this long (toolbar scanning). */
const WARM_MS = 400;
const GAP = 6;

interface Tip {
  text: string;
  rect: DOMRect;
}

/** Elements with a native `title` get this styled, faster tooltip instead. */
function adopt(el: Element): string | null {
  const title = el.getAttribute("title");
  if (title !== null) {
    el.removeAttribute("title");
    if (title) {
      el.setAttribute("data-tip", title);
      // Icon-only controls relied on the title as their accessible name.
      if (!el.hasAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", title);
    }
  }
  return el.getAttribute("data-tip");
}

/**
 * One app-wide tooltip layer. Any element with `title` (or `data-tip`) shows a
 * themed tooltip after a short delay; moving across neighbours keeps it warm.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const owner = useRef<Element | null>(null);
  const lastHide = useRef(0);
  const visible = useRef(false);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current);
      if (visible.current) lastHide.current = Date.now();
      visible.current = false;
      owner.current = null;
      setTip(null);
    };
    const onOver = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.("[title], [data-tip]");
      if (!el || el === owner.current) return;
      const text = adopt(el);
      hide();
      // data-tip-clipped: only worth showing when the text is cut off.
      if (!text || (el.hasAttribute("data-tip-clipped") && el.scrollWidth <= el.clientWidth)) return;
      owner.current = el;
      const show = () => {
        if (owner.current !== el || !el.isConnected) return;
        visible.current = true;
        setTip({ text, rect: el.getBoundingClientRect() });
      };
      if (Date.now() - lastHide.current < WARM_MS) show();
      else timer.current = window.setTimeout(show, SHOW_DELAY);
    };
    const onOut = (e: PointerEvent) => {
      if (owner.current && !owner.current.contains(e.relatedTarget as Node | null)) hide();
    };
    const opts = { capture: true, passive: true } as const;
    document.addEventListener("pointerover", onOver, opts);
    document.addEventListener("pointerout", onOut, opts);
    document.addEventListener("pointerdown", hide, opts);
    document.addEventListener("keydown", hide, opts);
    document.addEventListener("scroll", hide, opts);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("pointerover", onOver, opts);
      document.removeEventListener("pointerout", onOut, opts);
      document.removeEventListener("pointerdown", hide, opts);
      document.removeEventListener("keydown", hide, opts);
      document.removeEventListener("scroll", hide, opts);
      window.removeEventListener("blur", hide);
      window.clearTimeout(timer.current);
    };
  }, []);

  // Place below the target (above when there is no room), clamped to the window.
  useEffect(() => {
    if (!tip || !bubble.current) {
      setPos(null);
      return;
    }
    const b = bubble.current.getBoundingClientRect();
    const { rect } = tip;
    const above = rect.bottom + GAP + b.height > window.innerHeight - 4;
    const top = above ? rect.top - GAP - b.height : rect.bottom + GAP;
    const left = Math.min(Math.max(4, rect.left + rect.width / 2 - b.width / 2), window.innerWidth - b.width - 4);
    setPos({ left, top, above });
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={bubble}
      className={clsx("tooltip", pos && "shown", pos?.above && "above")}
      role="tooltip"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
    >
      {tip.text}
    </div>
  );
}
