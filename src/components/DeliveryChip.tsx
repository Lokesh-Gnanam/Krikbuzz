"use client";

import { deliveryChipLabel, type BallEvent } from "@/lib/cricket/types";

interface DeliveryChipProps {
  ball: BallEvent;
  animate?: boolean;
  size?: "sm" | "md";
}

export function DeliveryChip({ ball, animate = false, size = "md" }: DeliveryChipProps) {
  const label = deliveryChipLabel(ball);
  const sizeClass =
    size === "sm"
      ? "h-7 min-w-7 px-1.5 text-[11px]"
      : "h-8 min-w-8 px-2 text-xs";

  let colorClass = "bg-[#FFFFFF] text-[#142130] ring-1 ring-[#8EA8C3]/60";
  if (ball.isWicket) {
    colorClass = "bg-[#9E1F34] text-white font-bold ring-1 ring-[#9E1F34]";
  } else if (ball.runs === 6 && ball.isLegal) {
    colorClass = "bg-[#FA9500] text-[#142130] font-extrabold ring-1 ring-[#D97F00]";
  } else if (ball.runs === 4 && ball.isLegal) {
    colorClass = "bg-[#CDFFF9] text-[#085950] font-extrabold ring-1 ring-[#085950]/30";
  } else if (ball.extraType === "wide" || ball.extraType === "noball") {
    colorClass = "bg-[#FFDAC6] text-[#733900] font-bold ring-1 ring-[#FA9500]/45";
  } else if (ball.runs === 0) {
    colorClass = "bg-[#ECF2F6] text-[#455D73] ring-1 ring-[#8EA8C3]/40";
  }

  return (
    <span
      title={`Seq #${ball.seq} • ${ball.over}.${ball.ball} • ${ball.batter}`}
      className={`tabular-nums inline-flex shrink-0 items-center justify-center rounded-full font-semibold leading-none ${sizeClass} ${colorClass} ${
        animate ? "kb-animate-chip" : ""
      }`}
    >
      {label}
    </span>
  );
}
