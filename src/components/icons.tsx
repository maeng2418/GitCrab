/** Small stroke icons (12px) shared by ref chips and the left panel.
 * `title` becomes the accessible name only; visible hints come from the parent's tooltip. */
type IconProps = { size?: number; title?: string };

function Svg({ size = 12, title, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {children}
    </svg>
  );
}

/** Local branch (this computer). */
export const LocalIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="3" width="11" height="7.5" rx="1" />
    <path d="M1 13h14" />
  </Svg>
);

/** Remote-tracking branch (e.g. origin). */
export const RemoteIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 12.5h7a3 3 0 0 0 .4-5.97A4 4 0 0 0 4.2 7.1 2.75 2.75 0 0 0 4.5 12.5Z" />
  </Svg>
);

export const TagIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 2.5h5.5l6.5 6.5-5 5-6.5-6.5Z" />
    <circle cx="5.2" cy="5.7" r="0.9" fill="currentColor" stroke="none" />
  </Svg>
);

export const StashIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="3" width="12" height="3.5" rx="0.8" />
    <path d="M3 6.5v6.5h10V6.5M6.5 9.5h3" />
  </Svg>
);

export const HeadIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 8.5 6.5 12 13 4.5" />
  </Svg>
);

/* ---------- Toolbar / chrome (16px) ---------- */

export const PanelIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="M6 2.5v11" />
  </Svg>
);

export const UndoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 3.5 2.5 6.5l3 3" />
    <path d="M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7" />
  </Svg>
);

export const RedoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m10.5 3.5 3 3-3 3" />
    <path d="M13.5 6.5H6a3.5 3.5 0 0 0 0 7h3" />
  </Svg>
);

export const PullIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 1.5v8.5M4.5 6.5 8 10l3.5-3.5" />
    <path d="M2.5 11.5v2h11v-2" />
  </Svg>
);

export const PushIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 11V2.5M4.5 6 8 2.5 11.5 6" />
    <path d="M2.5 11.5v2h11v-2" />
  </Svg>
);

export const BranchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="5" r="1.5" />
    <path d="M4.5 5v6M11.5 6.5c0 3-7 2-7 4.5" />
  </Svg>
);

export const PopIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="8" width="12" height="5.5" rx="0.8" />
    <path d="M8 10.5V2.5M5.5 5 8 2.5 10.5 5" />
  </Svg>
);

export const TerminalIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="m4.5 6 2 2-2 2M8.5 10.5h3" />
  </Svg>
);

export const EditorIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.5 2.5 13.5 5.5 6 13H3v-3Z" />
    <path d="m9 4 3 3" />
  </Svg>
);

export const FolderIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.5 4.5a1 1 0 0 1 1-1h3.5l1.5 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z" />
  </Svg>
);

export const RefreshIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
    <path d="M13.5 2.5v3h-3" />
  </Svg>
);

export const ChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 6 4 4 4-4" />
  </Svg>
);

export const ChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 4 4 4-4 4" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Svg>
);

export const PlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);

export const GearIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
  </Svg>
);

export const RepoIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 13.5V3a1 1 0 0 1 1-1h8v9.5h-8a1 1 0 0 0-1 1 1 1 0 0 0 1 1h8" />
  </Svg>
);

export const EyeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="2" />
  </Svg>
);

export const EyeOffIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.2 3.8A6.6 6.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.8 2.3M4.3 4.9A11 11 0 0 0 1.5 8S4 12.5 8 12.5a6.4 6.4 0 0 0 3.1-.8" />
    <path d="m2 2 12 12" />
  </Svg>
);

export const SoloIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
  </Svg>
);

export const ListIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" />
  </Svg>
);

export const TreeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 2.5v9.5h3.5M3 6.5h3.5" />
    <rect x="7.5" y="4.5" width="6" height="4" rx="0.8" />
    <rect x="7.5" y="10" width="6" height="4" rx="0.8" />
  </Svg>
);

export const SortIcon = ({ desc, ...p }: IconProps & { desc?: boolean }) => (
  <Svg {...p}>
    <path d={desc ? "M4.5 13V3M2.5 11l2 2 2-2" : "M4.5 3v10M2.5 5l2-2 2 2"} />
    <path d="M9 4h4.5M9 8h3.5M9 12h2" />
  </Svg>
);

export const ZoomIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3.5 3.5M5 7h4M7 5v4" />
  </Svg>
);
