// The board's band.colour names, drawn as a wash of T3's own palette in its light and dark themes.
export const bandNames = ["red", "orange", "yellow", "green", "aqua", "blue", "violet", "magenta"] as const;
export type BandColour = (typeof bandNames)[number];

export const bandColour = (value: unknown): BandColour | undefined =>
  (bandNames as readonly unknown[]).includes(value) ? value as BandColour : undefined;

const grounds: Record<BandColour, string> = {
  red: "bg-red-500/10 dark:bg-red-500/15",
  orange: "bg-orange-500/10 dark:bg-orange-500/15",
  yellow: "bg-yellow-500/15",
  green: "bg-green-500/10 dark:bg-green-500/15",
  aqua: "bg-teal-500/10 dark:bg-teal-500/15",
  blue: "bg-blue-500/10 dark:bg-blue-500/15",
  violet: "bg-violet-500/10 dark:bg-violet-500/15",
  magenta: "bg-fuchsia-500/10 dark:bg-fuchsia-500/15",
};

// Unset or none keeps the pane's own violet wash.
export const bandGround = (colour?: BandColour) => colour ? grounds[colour] : "bg-violet-500/5";

// Everything on the band's line shares one height, so nothing jumps when a part comes or goes.
export const press = "flex min-w-0 items-center gap-1.5 rounded-md text-start hover:bg-foreground/5 " +
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
export const chip = press + " h-7 shrink-0 px-1.5 tabular-nums pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center";
