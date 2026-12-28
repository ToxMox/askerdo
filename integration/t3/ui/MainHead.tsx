import type { Agent } from "./agents";
import { countWords, current, needsUser } from "./agents";
import type { AgentReadings } from "./agentReadings";
import { quietAfter } from "./AgentRow";
import { Tooltip } from "./HoverCard";
import { contextReading, type Context } from "./session";
import { ProviderIcon, providerKind } from "./t3Parts";
import { useAgentReading, useMinute } from "./useAgentFacts";

const middle = { x: 18, y: 20.5 }, orbit = 13.4, most = 24;
const violet = "fill-[#6913d2] dark:fill-[#bc82ff]";

// Blue while it works. Another color only where the user would want to look, the same as in the agent's row.
function Dot({ agent, readings, x, y, r }: { agent: Agent; readings: AgentReadings | undefined; x: number; y: number; r: number }) {
  const reading = useAgentReading(readings, agent), now = useMinute();
  const quiet = agent.status === "running" && !reading?.calling && reading?.last !== undefined && now - reading.last >= quietAfter;
  const tone = needsUser(agent) || agent.status === "unconfirmed" ? "needsYou" : agent.limited || agent.status === "failed" ? "failed" : quiet || agent.offline ? "quiet" : "running";
  return <circle data-askerdo-dot={tone} cx={x} cy={y} r={r} className={tone === "needsYou" ? "fill-amber-500" : tone === "failed" ? "fill-red-600 dark:fill-red-500" :
    "fill-[#008ac7] dark:fill-[#39c9ff]" + (tone === "quiet" ? " opacity-40" : "")} />;
}

// The main thread, which leads the agents: its context as a ring, a crown, and one dot for each agent at work.
// The dots spread from the bottom and shrink as more join. Past the last one the words say how many.
export function MainHead({ logo, context, agents, readings }: {
  logo: Agent["logo"]; context: Context | null | undefined; agents: readonly Agent[]; readings: AgentReadings | undefined;
}) {
  const { capacity, target, warn } = contextReading(context), limit = target ?? capacity;
  const share = context && limit ? Math.min(1, context.usedTokens / limit) : undefined;
  // A finished agent stays listed above a helper that still runs, and has no dot.
  const now = useMinute(), at = agents.filter(agent => current(agent, now)), shown = at.slice(0, most), n = shown.length;
  const gap = Math.min(38, 224 / Math.max(1, n - 1)), r = n <= 8 ? 2 : n <= 12 ? 1.6 : n <= 16 ? 1.3 : 1;
  const words = "This thread" + (share === undefined ? "" : ", " + Math.round(share * 100) + "% of its context used") +
    (at.length ? ". Its agents: " + countWords(at) : "");
  return <Tooltip text={words}><span role="img" aria-label={words} data-askerdo-main-head={n} className="relative -mx-[3px] inline-grid size-9 shrink-0 place-items-center" style={{ paddingTop: 5 }}>
    <svg viewBox="0 0 36 36" fill="none" strokeWidth="2.2" stroke="currentColor" className="absolute inset-0 size-full">
      <g transform={`rotate(-90 ${middle.x} ${middle.y})`}>
        <circle cx={middle.x} cy={middle.y} r="9.6" className="text-foreground/25" />
        {!!share && <circle cx={middle.x} cy={middle.y} r="9.6" pathLength="100" strokeDasharray={share * 100 + " 100"}
          className={warn ? "text-amber-500" : "text-[#008ac7] dark:text-[#39c9ff]"} />}
      </g>
      <g stroke="none">
        <path d="M10.8 10.4L9.2 2.6L14.1 5.8L18 1.2L21.9 5.8L26.8 2.6L25.2 10.4Q18 7.4 10.8 10.4Z" className={violet} />
        {shown.map((agent, i) => {
          const angle = (90 + gap * (i - (n - 1) / 2)) * Math.PI / 180;
          return <Dot key={agent.id()} agent={agent} readings={readings} x={middle.x + orbit * Math.cos(angle)} y={middle.y + orbit * Math.sin(angle)} r={r} />;
        })}
      </g>
    </svg>
    {logo && <ProviderIcon driverKind={providerKind(logo.driver)} displayName={logo.name} iconClassName="size-3.5" />}
  </span></Tooltip>;
}
