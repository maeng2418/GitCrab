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

/** Crosshair: bring the current position into view. */
export const LocateIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="4" />
    <path d="M8 1.5v2.5M8 12v2.5M1.5 8H4M12 8h2.5" />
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

/** Eight-tooth cog (generated polygon) with a hub; reads as "settings", not a sun. */
export const GearIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.73 3.27L6.97 1.48L9.03 1.48L9.27 3.27L10.45 3.76L11.88 2.66L13.34 4.12L12.24 5.55L12.73 6.73L14.52 6.97L14.52 9.03L12.73 9.27L12.24 10.45L13.34 11.88L11.88 13.34L10.45 12.24L9.27 12.73L9.03 14.52L6.97 14.52L6.73 12.73L5.55 12.24L4.12 13.34L2.66 11.88L3.76 10.45L3.27 9.27L1.48 9.03L1.48 6.97L3.27 6.73L3.76 5.55L2.66 4.12L4.12 2.66L5.55 3.76Z" />
    <circle cx="8" cy="8" r="2" />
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

/* ---------- File change types (GitKraken: pencil / plus / minus / file-arrow) ---------- */

export const ModifiedIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M11 2.5 13.5 5 6 12.5l-3.5 1 1-3.5Z" />
  </Svg>
);

export const AddedIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 2.5v11M2.5 8h11" />
  </Svg>
);

export const DeletedIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 8h11" />
  </Svg>
);

export const RenamedIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5Z" />
    <path d="M9.5 1.5V5H13M5.5 10h5M8.5 8l2 2-2 2" />
  </Svg>
);

export const ConflictIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 1.8 14.5 13.5h-13Z" />
    <path d="M8 6.5v3M8 11.5h.01" />
  </Svg>
);

export const TrashIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.6 8.7h6.8l.6-8.7M6.6 7v4M9.4 7v4" />
  </Svg>
);

export const SearchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3.5 3.5" />
  </Svg>
);
