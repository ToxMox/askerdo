import { Workflow } from "lucide-react";
import { ProviderIcon, providerKind } from "./t3Parts";

// An agent: a robot's head with its provider's logo as the face. A circle is always the chat's own context or
// an account's limit, so an agent never is one. The head's outline fills toward the point where the agent
// compacts, turns amber near it, and is dashed with no reading.
export function AgentHead({ logo, used, limit, compacts = false, old = false, size = 30, workflow = false }: {
  logo?: { driver: string; name: string } | undefined;
  used?: number | undefined; limit?: number | undefined;
  // The limit is where it compacts, not the model's whole window.
  compacts?: boolean | undefined;
  // An earlier reading stays, dimmed.
  old?: boolean; size?: number; workflow?: boolean;
}) {
  const share = used !== undefined && limit ? Math.min(1, used / limit) : undefined;
  const near = share !== undefined && share >= (compacts ? .9 : .85);
  const large = size >= 28, glyph = large ? "size-3.5" : "size-3";
  // Whole pixels at both sizes: the antenna on top, an ear on each side, the head between them.
  const top = large ? 6 : 4, mid = size / 2, right = size - 3, bottom = size - 1, y = top + 1, r = large ? 5 : 4, ear = (y + bottom) / 2;
  const head = `M${mid} ${y}H${right - r}A${r} ${r} 0 0 1 ${right} ${y + r}V${bottom - r}A${r} ${r} 0 0 1 ${right - r} ${bottom}H${3 + r}A${r} ${r} 0 0 1 3 ${bottom - r}V${y + r}A${r} ${r} 0 0 1 ${3 + r} ${y}Z`;
  return <span aria-hidden="true" data-askerdo-agent-head={share === undefined ? "none" : near ? "near" : "reported"}
    className="relative inline-grid shrink-0 place-items-center text-foreground" style={{ width: size, height: size, paddingTop: top }}>
    <svg viewBox={`0 0 ${size} ${size}`} fill="none" strokeWidth="2" stroke="currentColor" className="absolute inset-0 size-full">
      <g className="text-muted-foreground">
        <path d={`M${mid} 3V${top}M1 ${ear - 2.5}v5M${size - 1} ${ear - 2.5}v5`} strokeLinecap="round" />
        <circle cx={mid} cy="2" r="2" fill="currentColor" stroke="none" />
      </g>
      {/* A long dash round each corner and a short one on each side: even dashes would round the head to a circle. */}
      <path d={head} pathLength="100" className="text-foreground/30" {...share === undefined && { strokeDasharray: "5 3.5 13 3.5", strokeDashoffset: 2.5 }} />
      {share !== undefined && share > 0 && <path d={head} pathLength="100" strokeDasharray={share * 100 + " 100"}
        className={(near ? "text-amber-500" : "text-[#008ac7] dark:text-[#39c9ff]") + (old ? " opacity-45" : "")} />}
      {!logo && !workflow && <path d={`M${mid - 3} ${ear - 1.5}v3M${mid + 3} ${ear - 1.5}v3`} strokeLinecap="round" className="text-muted-foreground" />}
    </svg>
    {workflow ? <Workflow className={glyph + " text-muted-foreground"} /> : logo &&
      <ProviderIcon driverKind={providerKind(logo.driver)} displayName={logo.name} iconClassName={glyph} />}
  </span>;
}
