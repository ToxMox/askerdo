import { Bot, Workflow } from "lucide-react";
import { ProviderIcon, providerKind } from "./t3Parts";

// The context meter around a provider's logo. It fills toward the point where
// the agent compacts, turns amber near it, and is dashed with no reading.
export function ContextRing({ logo, used, limit, compacts = false, old = false, size = 30, workflow = false }: {
  logo?: { driver: string; name: string } | undefined;
  used?: number | undefined; limit?: number | undefined;
  // The limit is where it compacts, not the model's whole window.
  compacts?: boolean | undefined;
  // An earlier reading stays, dimmed.
  old?: boolean; size?: number; workflow?: boolean;
}) {
  const share = used !== undefined && limit ? Math.min(1, used / limit) : undefined;
  const near = share !== undefined && share >= (compacts ? .9 : .85);
  const glyph = size >= 28 ? "size-3.5" : "size-3";
  return <span aria-hidden="true" data-askerdo-ring={share === undefined ? "none" : near ? "near" : "reported"}
    className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
    <svg viewBox="0 0 30 30" fill="none" strokeWidth="3" stroke="currentColor" className="absolute inset-0 size-full -rotate-90">
      <circle cx="15" cy="15" r="13" className="text-foreground/15" strokeDasharray={share === undefined ? "2 3.1" : undefined} />
      {share !== undefined && share > 0 && <circle cx="15" cy="15" r="13" pathLength="100" strokeDasharray={share * 100 + " 100"}
        className={(near ? "text-amber-500" : "text-[#008ac7] dark:text-[#39c9ff]") + (old ? " opacity-45" : "")} />}
    </svg>
    {workflow ? <Workflow className={glyph + " text-muted-foreground"} /> : logo ?
      <ProviderIcon driverKind={providerKind(logo.driver)} displayName={logo.name} iconClassName={glyph} /> :
      <Bot className={glyph + " text-muted-foreground"} />}
  </span>;
}
