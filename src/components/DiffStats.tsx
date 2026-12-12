import { diffKind, type DiffKind, type DiffStats as Stats } from "../diffStats";
import { clsx } from "clsx";
import { STATUS_LABEL } from "../format";
import { t, type Key } from "../i18n";
import { AddedIcon, ConflictIcon, DeletedIcon, ModifiedIcon, RenamedIcon } from "./icons";

const ORDER: DiffKind[] = ["modified", "added", "deleted", "renamed"];
const ICON = { modified: ModifiedIcon, added: AddedIcon, deleted: DeletedIcon, renamed: RenamedIcon };
const TOOLTIP: Record<DiffKind, Key> = {
  modified: "diff.stats.tooltip.modified",
  added: "diff.stats.tooltip.added",
  deleted: "diff.stats.tooltip.deleted",
  renamed: "diff.stats.tooltip.renamed",
};
const VERBOSE: Record<DiffKind, Key> = {
  modified: "diff.stats.status.modified",
  added: "diff.stats.status.added",
  deleted: "diff.stats.status.deleted",
  renamed: "diff.stats.status.renamed",
};

/** One coloured change-type icon for a file row (unchanged files get a quiet dot). */
export function FileStatusIcon({ status }: { status: string }) {
  const label = STATUS_LABEL[status] ? t(STATUS_LABEL[status]) : status ? status : t("diff.fileStatus.label.unchanged");
  if (status === "U")
    return (
      <span className="fs-icon k-conflict" title={label}>
        <ConflictIcon size={13} title={label} />
      </span>
    );
  const kind = diffKind(status);
  if (!kind)
    return (
      <span className="fs-icon k-none" aria-hidden>
        ·
      </span>
    );
  const Icon = ICON[kind];
  return (
    <span className={clsx("fs-icon", `k-${kind}`)} title={label}>
      <Icon size={13} title={label} />
    </span>
  );
}

/** `✎ 3  + 2  − 1` readout; `verbose` adds the word ("3 수정"). */
export function DiffStats({ stats, verbose, className }: { stats: Stats; verbose?: boolean; className?: string }) {
  const parts = ORDER.filter((k) => stats[k] > 0);
  if (parts.length === 0) return null;
  return (
    <span className={clsx("diff-stats", className)}>
      {parts.map((k) => {
        const Icon = ICON[k];
        return (
          <span key={k} className={clsx("ds-item", `k-${k}`)} title={t(TOOLTIP[k], { n: stats[k] })}>
            <Icon size={12} />
            <span className="ds-count">{verbose ? t(VERBOSE[k], { n: stats[k] }) : stats[k]}</span>
          </span>
        );
      })}
    </span>
  );
}
