import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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

function MenuList({
  items,
  x,
  y,
  onDone,
  onBack,
  enter = 0,
}: {
  items: MenuItem[];
  x: number;
  y: number;
  onDone: () => void;
  /** Submenus only: ArrowLeft hands focus back to the parent item. */
  onBack?: () => void;
  /** Bumped by the parent to move focus into a submenu that hover already opened. */
  enter?: number;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
  const [pos, setPos] = useState({ x, y });
  const [openSub, setOpenSub] = useState<number | null>(null);
  const [subEnter, setSubEnter] = useState(0);
  const list = useMemo(() => tidy(items), [items]);
  const usable = (i: number) => {
    const it = list[i];
    return it !== "separator" && !it.disabled;
  };
  const firstUsable = () => list.findIndex((_, i) => usable(i));
  const [active, setActive] = useState<number | null>(() => (onBack ? null : firstUsable()));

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

  useEffect(() => {
    if (active !== null) itemRefs.current[active]?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    if (enter) setActive((a) => a ?? firstUsable());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enter]);

  const step = (dir: number) => {
    const n = list.length;
    let i = active ?? (dir > 0 ? -1 : 0);
    for (let k = 0; k < n; k++) {
      i = (i + dir + n) % n;
      if (usable(i)) {
        // Moving the highlight leaves a hover-opened submenu behind; it belongs to the old item.
        setOpenSub(null);
        return setActive(i);
      }
    }
  };
  const edge = (dir: 1 | -1) => {
    for (let k = 0; k < list.length; k++) {
      const i = dir === 1 ? k : list.length - 1 - k;
      if (usable(i)) {
        setOpenSub(null);
        return setActive(i);
      }
    }
  };
  const openAt = (i: number) => {
    setOpenSub(i);
    setSubEnter((n) => n + 1);
  };
  const activate = (i: number) => {
    const item = list[i];
    if (item === "separator" || item.disabled) return;
    if (item.submenu) return openAt(i);
    onDone();
    item.onClick?.();
  };

  return (
    <ul
      className="ctx-menu"
      ref={ref}
      style={{ left: pos.x, top: pos.y }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const item = active === null ? null : list[active];
        const handled = () => {
          e.preventDefault();
          e.stopPropagation();
        };
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          handled();
          step(e.key === "ArrowDown" ? 1 : -1);
        } else if (e.key === "Home" || e.key === "End") {
          handled();
          edge(e.key === "Home" ? 1 : -1);
        } else if (e.key === "ArrowRight" && active !== null && item && item !== "separator" && item.submenu) {
          handled();
          openAt(active);
        } else if ((e.key === "ArrowLeft" || e.key === "Escape") && onBack) {
          // Only a submenu consumes Escape; the root menu leaves it to the provider.
          handled();
          onBack();
        } else if ((e.key === "Enter" || e.key === " ") && active !== null) {
          handled();
          activate(active);
        }
      }}
    >
      {list.map((item, i) =>
        item === "separator" ? (
          <li key={i} className="ctx-sep" role="separator" />
        ) : (
          <li
            key={i}
            ref={(n) => {
              itemRefs.current[i] = n;
            }}
            tabIndex={-1}
            role={item.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            aria-checked={item.checked}
            aria-disabled={item.disabled}
            aria-haspopup={item.submenu ? "menu" : undefined}
            aria-expanded={item.submenu ? openSub === i : undefined}
            className={clsx("ctx-item", item.danger && "danger", item.disabled && "disabled", (openSub === i || active === i) && "open")}
            onMouseEnter={() => {
              if (item.disabled) return;
              setActive(i);
              setOpenSub(item.submenu ? i : null);
              // Hover opens without taking focus: a stale enter count would focus the first item.
              setSubEnter(0);
            }}
            onClick={(e) => {
              e.stopPropagation();
              activate(i);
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
            {item.submenu && openSub === i && (
              <SubMenu
                items={item.submenu}
                anchor={ref}
                index={i}
                enter={subEnter}
                onDone={onDone}
                onBack={() => {
                  setOpenSub(null);
                  setSubEnter(0);
                  setActive(i);
                  itemRefs.current[i]?.focus({ preventScroll: true });
                }}
              />
            )}
          </li>
        ),
      )}
    </ul>
  );
}

function SubMenu({
  items,
  anchor,
  index,
  enter,
  onDone,
  onBack,
}: {
  items: MenuItem[];
  anchor: React.RefObject<HTMLUListElement | null>;
  index: number;
  enter: number;
  onDone: () => void;
  onBack: () => void;
}) {
  const li = anchor.current?.children[index] as HTMLElement | undefined;
  const r = li?.getBoundingClientRect();
  if (!r) return null;
  return <MenuList items={items} x={r.right - 2} y={r.top - 4} onDone={onDone} onBack={onBack} enter={enter} />;
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const restore = useRef<HTMLElement | null>(null);
  const close = useCallback(() => {
    setMenu(null);
    restore.current?.focus({ preventScroll: true });
    restore.current = null;
  }, []);

  const open = useCallback<OpenMenu>((e, items) => {
    e.preventDefault?.();
    if (tidy(items).length === 0) return;
    restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
