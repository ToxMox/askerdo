import type { ReactNode } from "react";

const size = 28;

// A provider limit as a ring with its percent inside. A logo behind the number stays a hint: the rim in the
// message box's own color keeps the number readable over any logo.
export function LimitRing({ value, low, logo, old = false }: {
  value: number; low: boolean; logo?: ReactNode;
  // Its reset has passed and no new reading came yet.
  old?: boolean;
}) {
  const shown = String(value), type = shown.length > 2 ? 10 : 12;
  return <span aria-hidden="true" data-askerdo-limit={low ? "low" : "even"} className={"relative inline-grid shrink-0 place-items-center" + (old ? " opacity-50" : "")}
    style={{ width: size, height: size }}>
    {logo && <span className="absolute inset-0 grid place-items-center opacity-70">{logo}</span>}
    <svg viewBox="0 0 28 28" fill="none" strokeWidth="2.25" stroke="currentColor" className="absolute inset-0 size-full overflow-visible">
      <g transform="rotate(-90 14 14)">
        <circle cx="14" cy="14" r="12.8" className="text-foreground/15" />
        {value > 0 && <circle cx="14" cy="14" r="12.8" pathLength="100" strokeDasharray={value + " 100"}
          className={low ? "text-amber-500" : "text-[#008ac7] dark:text-[#39c9ff]"} />}
      </g>
      {/* A digit is .72 of the type size tall, so this puts its middle on the ring's. */}
      <text x="14" y={14 + type * .36} textAnchor="middle" fontSize={type} strokeWidth={logo ? 3 : 0} strokeLinejoin="round" paintOrder="stroke"
        className="fill-foreground stroke-(--chat-composer-glass-surface,var(--background)) font-semibold tabular-nums">{shown}</text>
    </svg>
  </span>;
}
