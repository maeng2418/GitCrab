import type { GraphRow } from "./types";

/**
 * Commits matching every whitespace-separated term of `query`, in graph order.
 * A term matches the subject, author name or email, a ref name, or the start of the sha.
 */
export function searchRows(rows: GraphRow[], query: string): string[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return rows
    .filter((r) => {
      if (r.isWip) return false;
      const text = `${r.subject}\n${r.author}\n${r.email}\n${r.refs.map((x) => x.name).join("\n")}`.toLowerCase();
      return terms.every((t) => text.includes(t) || (t.length >= 4 && r.sha.startsWith(t)));
    })
    .map((r) => r.sha);
}
