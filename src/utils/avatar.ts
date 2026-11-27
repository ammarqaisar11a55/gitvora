/** GitHub avatar for an email, when it can be derived without a lookup. */
export function avatarUrlForEmail(email: string, size = 64): string | null {
  const e = email.trim().toLowerCase();
  if (!e) return null;
  const noreply = e.match(/^(?:(\d+)\+)?([^@]+)@users\.noreply\.github\.com$/);
  if (noreply) {
    return noreply[1]
      ? `https://avatars.githubusercontent.com/u/${noreply[1]}?s=${size}&v=4`
      : `https://avatars.githubusercontent.com/${encodeURIComponent(noreply[2])}?s=${size}`;
  }
  return `https://avatars.githubusercontent.com/u/e?email=${encodeURIComponent(e)}&s=${size}`;
}

/** Stable hue for a string (used for initials avatars). */
export function hueFor(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
