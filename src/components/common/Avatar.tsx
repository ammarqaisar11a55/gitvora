import { useState } from "react";
import clsx from "clsx";
import { avatarUrlForEmail, hueFor, initials } from "@/utils/avatar";
import { useApp } from "@/store/app";

interface AvatarProps {
  name: string;
  email?: string | null;
  url?: string | null;
  size?: number;
  className?: string;
  /** Only fetch remote avatars when allowed (e.g. repository is on GitHub). */
  remote?: boolean;
}

export function Avatar({ name, email, url, size = 20, className, remote = true }: AvatarProps) {
  const load = useApp((s) => s.preferences?.loadAvatars ?? true);
  const [failed, setFailed] = useState(false);
  const src = url ?? (remote && load && email ? avatarUrlForEmail(email, size * 2) : null);
  const hue = hueFor(email || name);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        title={email ? `${name} <${email}>` : name}
        width={size}
        height={size}
        className={clsx("flex-none rounded-full bg-bg-alt", className)}
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
        referrerPolicy="no-referrer"
        draggable={false}
      />
    );
  }
  return (
    <span
      title={email ? `${name} <${email}>` : name}
      className={clsx("inline-flex flex-none items-center justify-center rounded-full font-semibold text-white", className)}
      style={{ width: size, height: size, fontSize: Math.max(8, size * 0.42), background: `hsl(${hue} 45% 48%)` }}
    >
      {initials(name)}
    </span>
  );
}
