// Intra-line change highlighting for modified line pairs.

export interface Range {
  start: number;
  end: number;
}

/**
 * Find the differing middle section of two lines by trimming the common
 * prefix and suffix. Returns null when the lines are too different to be useful.
 */
export function changedRanges(a: string, b: string): { a: Range; b: Range } | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < max && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < max - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const ra = { start: prefix, end: a.length - suffix };
  const rb = { start: prefix, end: b.length - suffix };
  const common = prefix + suffix;
  // If almost nothing is shared, highlighting the whole line adds noise.
  if (common < 3 || common < Math.min(a.length, b.length) * 0.25) return null;
  return { a: ra, b: rb };
}
