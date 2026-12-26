"use client";

export type ConnectionState = "live" | "catching-up" | "offline" | "setup-needed";

export function KrikbuzzMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="18" cy="18" r="16" fill="#FA9500" />
      <circle cx="18" cy="18" r="15.25" stroke="#142130" strokeWidth="1.5" strokeOpacity="0.16" />
      {/* Angled cricket ball seam */}
      <path
        d="M9.5 25.5C13.5 18 18.5 13 26.5 10.5"
        stroke="#142130"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M8.5 21.8C12 15.8 16.4 11.4 23 8.8"
        stroke="#FFF8EE"
        strokeWidth="1.4"
        strokeDasharray="2.2 2.4"
        strokeLinecap="round"
      />
      <path
        d="M12.5 27.6C16.2 21.4 20.6 17 27.5 14.2"
        stroke="#FFF8EE"
        strokeWidth="1.4"
        strokeDasharray="2.2 2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function KrikbuzzLogo() {
  return (
    <div className="flex items-center gap-2">
      <KrikbuzzMark className="h-7 w-7 shrink-0" />
      <div className="flex items-baseline gap-1">
        <span className="text-[19px] font-extrabold tracking-tight text-[#142130]">
          Krikbuzz
        </span>
        <span className="rounded-sm bg-[#FA9500] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#142130]">
          Live
        </span>
      </div>
    </div>
  );
}

export function ConnectionPill({ state }: { state: ConnectionState }) {
  if (state === "live") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-[#CDFFF9] px-2.5 py-1 text-[11px] font-semibold text-[#085950] ring-1 ring-[#085950]/15"
        role="status"
        aria-live="polite"
      >
        <span className="kb-live-dot h-2 w-2 rounded-full bg-[#0A7A6C]" />
        Live
      </span>
    );
  }

  if (state === "catching-up") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-[#FFDAC6] px-2.5 py-1 text-[11px] font-semibold text-[#733900] ring-1 ring-[#733900]/15"
        role="status"
        aria-live="polite"
      >
        <span className="h-2 w-2 rounded-full bg-[#FA9500]" />
        Catching up
      </span>
    );
  }

  if (state === "setup-needed") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-[#E8EEF4] px-2.5 py-1 text-[11px] font-semibold text-[#2C465E] ring-1 ring-[#8EA8C3]/50"
        role="status"
      >
        <span className="h-2 w-2 rounded-full bg-[#8EA8C3]" />
        DB Offline
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full bg-[#F6E5E5] px-2.5 py-1 text-[11px] font-semibold text-[#9E1F34] ring-1 ring-[#D4BEBE]"
      role="status"
      aria-live="polite"
    >
      <span className="h-2 w-2 rounded-full bg-[#9E1F34]" />
      Offline
    </span>
  );
}
