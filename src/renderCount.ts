/** Dev-only render counter: increments globalThis.__gitcrabRenders[name]. No-op in production builds. */
export function countRender(name: string): void {
  if (!import.meta.env.DEV) return;
  const g = globalThis as unknown as { __gitcrabRenders?: Record<string, number> };
  const counts = (g.__gitcrabRenders ??= {});
  counts[name] = (counts[name] ?? 0) + 1;
}
