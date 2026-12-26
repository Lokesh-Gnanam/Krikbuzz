"use client";

import { useEffect, useState } from "react";

interface LocalTimeProps {
  iso: string;
  includeSeconds?: boolean;
  className?: string;
}

function formatUtc(iso: string, includeSeconds: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  if (!includeSeconds) return `${hh}:${mm} UTC`;
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss} UTC`;
}

/**
 * Hydration-safe timestamp renderer (prevents React error #418).
 * Renders deterministic UTC text on SSR and initial hydration pass, then
 * switches smoothly to the viewer's local timezone after mount.
 */
export function LocalTime({ iso, includeSeconds = false, className = "" }: LocalTimeProps) {
  const [text, setText] = useState<string>(() => formatUtc(iso, includeSeconds));

  useEffect(() => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return;
    setText(
      date.toLocaleTimeString(
        [],
        includeSeconds
          ? { hour: "2-digit", minute: "2-digit", second: "2-digit" }
          : { hour: "2-digit", minute: "2-digit" },
      ),
    );
  }, [iso, includeSeconds]);

  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {text}
    </time>
  );
}
