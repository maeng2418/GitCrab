import { useEffect, useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import type { DiffTarget } from "../types";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
};

export function imageMime(path: string): string | null {
  return MIME[path.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

interface Side {
  path: string;
  rev: string | null;
}

/** The two versions a binary image diff compares, per target kind and file status. */
function sides(target: DiffTarget): { old: Side | null; new: Side | null } {
  const { file } = target;
  const orig = file.origPath ?? file.path;
  if (target.kind === "working") {
    if (file.status === "?") return { old: null, new: { path: file.path, rev: null } };
    if (target.staged) {
      return {
        old: file.status === "A" ? null : { path: orig, rev: "HEAD" },
        new: file.status === "D" ? null : { path: file.path, rev: "" },
      };
    }
    return { old: { path: orig, rev: "" }, new: file.status === "D" ? null : { path: file.path, rev: null } };
  }
  // "View all files": the file as it is in that commit, with nothing to compare against.
  if (!file.status) return { old: null, new: { path: file.path, rev: target.sha } };
  return {
    old: file.status === "A" ? null : { path: orig, rev: `${target.sha}^` },
    new: file.status === "D" ? null : { path: file.path, rev: target.sha },
  };
}

export function ImageDiff({ repo, target, epoch }: { repo: string; target: DiffTarget; epoch: number }) {
  const key = `${target.kind}|${target.kind === "commit" ? target.sha : `${target.staged}|${epoch}`}|${target.file.path}|${target.file.status}|${target.file.origPath}`;
  const [state, setState] = useState<{ key: string; old: string | null; new: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    const { old, new: next } = sides(target);
    const mime = imageMime(target.file.path) ?? "application/octet-stream";
    const load = async (side: Side | null) => {
      if (!side) return null;
      try {
        const buf = await api.fileImage(repo, side.path, side.rev);
        if (!alive) return null;
        const url = URL.createObjectURL(new Blob([buf], { type: mime }));
        urls.push(url);
        return url;
      } catch {
        // A side that does not exist (added/deleted file, root commit) or is too large.
        return null;
      }
    };
    void Promise.all([load(old), load(next)]).then(([o, n]) => {
      if (alive) setState({ key, old: o, new: n });
    });
    return () => {
      alive = false;
      for (const u of urls) URL.revokeObjectURL(u);
    };
    // `key` covers every part of the target the fetch depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, key]);

  const shown = state?.key === key ? state : null;
  if (!shown) return <div className="empty">{t("common.ui.status.loading")}</div>;
  if (!shown.old && !shown.new) return <div className="empty">{t("diff.body.empty.binary")}</div>;
  return (
    <div className="image-diff">
      {shown.old && (
        <figure>
          <figcaption>{t("diff.image.label.old")}</figcaption>
          <img src={shown.old} alt={t("diff.image.label.old")} />
        </figure>
      )}
      {shown.new && (
        <figure>
          <figcaption>{t("diff.image.label.new")}</figcaption>
          <img src={shown.new} alt={t("diff.image.label.new")} />
        </figure>
      )}
    </div>
  );
}
