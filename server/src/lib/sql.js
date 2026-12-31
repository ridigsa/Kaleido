// Small helpers for building SQL safely.

/** Escapes LIKE wildcards, so a search for "100%" finds a literal "100%", not everything. */
export function escapeLike(text) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
