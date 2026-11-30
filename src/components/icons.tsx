/** Small stroke icons (12px) shared by ref chips and the left panel. */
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
      {title && <title>{title}</title>}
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
