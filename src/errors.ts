export const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");
