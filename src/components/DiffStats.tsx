import { diffKind, type DiffKind, type DiffStats as Stats } from "../diffStats";
import { STATUS_LABEL } from "../format";
import { AddedIcon, ConflictIcon, DeletedIcon, ModifiedIcon, RenamedIcon } from "./icons";

const ORDER: DiffKind[] = ["modified", "added", "deleted", "renamed"];
const ICON = { modified: ModifiedIcon, added: AddedIcon, deleted: DeletedIcon, renamed: RenamedIcon };
const WORD: Record<DiffKind, string> = { modified: "수정", added: "추가", deleted: "삭제", renamed: "이름 변경" };

/** One coloured change-type icon for a file row (unchanged files get a quiet dot). */
export function FileStatusIcon({ status }: { status: string }) {
  const label = STATUS_LABEL[status] ?? (status ? status : "변경 없음");
  if (status === "U")
    return (
      <span className="fs-icon k-conflict" title={label}>
        <ConflictIcon size={13} title={label} />
      </span>
    );
  const kind = diffKind(status);
  if (!kind) return <span className="fs-icon k-none" aria-hidden>·</span>;
  const Icon = ICON[kind];
  return (
    <span className={`fs-icon k-${kind}`} title={label}>
      <Icon size={13} title={label} />
    </span>
  );
}

/** `✎ 3  + 2  − 1` readout; `verbose` adds the word ("3 수정"). */
export function DiffStats({ stats, verbose, className }: { stats: Stats; verbose?: boolean; className?: string }) {
  const parts = ORDER.filter((k) => stats[k] > 0);
  if (parts.length === 0) return null;
  return (
    <span className={`diff-stats${className ? ` ${className}` : ""}`}>
      {parts.map((k) => {
        const Icon = ICON[k];
        return (
          <span key={k} className={`ds-item k-${k}`} title={`${WORD[k]} ${stats[k]}개`}>
            <Icon size={12} />
            <span className="ds-count">
              {stats[k]}
              {verbose && ` ${WORD[k]}`}
            </span>
          </span>
        );
      })}
    </span>
  );
}
