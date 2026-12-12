import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";

export type MenuItem =
  | "separator"
  | {
      label: string;
      onClick?: () => void;
      danger?: boolean;
      disabled?: boolean;
      hint?: string;
      /** Renders a check column; true shows the mark. */
      checked?: boolean;
      submenu?: MenuItem[];
    };

type OpenMenu = (e: { clientX: number; clientY: number; preventDefault?: () => void }, items: MenuItem[]) => void;

const MenuContext = createContext<OpenMenu>(() => {});

export const useContextMenu = () => useContext(MenuContext);

/** Drops leading/trailing/double separators left over from conditional items. */
function tidy(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const item of items) {
    if (item === "separator" && (out.length === 0 || out[out.length - 1] === "separator")) continue;
    out.push(item);
  }
  while (out[out.length - 1] === "separator") out.pop();
  return out;
}

function MenuList({ items, x, y, onDone }: { items: MenuItem[]; x: number; y: number; onDone: () => void }) {
  const ref = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [openSub, setOpenSub] = useState<number | null>(null);

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [x, y]);

  return (
    <ul className="ctx-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {tidy(items).map((item, i) =>
        item === "separator" ? (
          <li key={i} className="ctx-sep" role="separator" />
        ) : (
          <li
            key={i}
            role={item.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            aria-checked={item.checked}
            aria-disabled={item.disabled}
            className={clsx("ctx-item", item.danger && "danger", item.disabled && "disabled", openSub === i && "open")}
            onMouseEnter={() => setOpenSub(item.submenu ? i : null)}
            onClick={(e) => {
              e.stopPropagation();
              if (item.disabled || item.submenu) return;
              onDone();
              item.onClick?.();
            }}
          >
            {item.checked !== undefined && (
              <span className="ctx-check" aria-hidden>
                {item.checked ? "✓" : ""}
              </span>
            )}
            <span className="ctx-label">{item.label}</span>
            {item.hint && <span className="ctx-hint">{item.hint}</span>}
            {item.submenu && <span className="ctx-arrow">›</span>}
            {item.submenu && openSub === i && <SubMenu items={item.submenu} anchor={ref} index={i} onDone={onDone} />}
          </li>
        ),
      )}
    </ul>
  );
}

function SubMenu({ items, anchor, index, onDone }: { items: MenuItem[]; anchor: React.RefObject<HTMLUListElement | null>; index: number; onDone: () => void }) {
  const li = anchor.current?.children[index] as HTMLElement | undefined;
  const r = li?.getBoundingClientRect();
  if (!r) return null;
  return <MenuList items={items} x={r.right - 2} y={r.top - 4} onDone={onDone} />;
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const close = useCallback(() => setMenu(null), []);

  const open = useCallback<OpenMenu>((e, items) => {
    e.preventDefault?.();
    if (tidy(items).length === 0) return;
    setMenu({ x: e.clientX, y: e.clientY, items });
  }, []);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu, close]);

  return (
    <MenuContext.Provider value={open}>
      {children}
      {menu && (
        <div className="ctx-backdrop" onMouseDown={close} onContextMenu={(e) => (e.preventDefault(), close())}>
          <div onMouseDown={(e) => e.stopPropagation()}>
            <MenuList items={menu.items} x={menu.x} y={menu.y} onDone={close} />
          </div>
        </div>
      )}
    </MenuContext.Provider>
  );
}
