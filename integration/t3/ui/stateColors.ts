import { completed, sky, success } from "./palette";

export type WorkState = "running" | "done" | "needsYou" | "review" | "waiting" | "failed";

// The one map from a state to its colors, in the light theme and the dark one:
// a dot or bar fill, small text, and a tinted badge. Always pair a color with a word or icon.
export const stateColors: Record<WorkState, { dot: string; ink: string; badge: string }> = {
  running: { dot: sky.fill, ink: sky.ink, badge: sky.badge },
  done: { dot: completed, ink: success, badge: "bg-green-600/10 dark:bg-green-500/10 " + success },
  needsYou: { dot: "bg-amber-500", ink: "text-amber-800 dark:text-[#ffb300]", badge: "bg-amber-500/10 text-amber-800 dark:text-[#ffb300]" },
  review: { dot: "bg-[#CE238E] dark:bg-[#FF62C4]", ink: "text-[#A81572] dark:text-[#FF62C4]",
    badge: "bg-[#CE238E]/10 text-[#A81572] dark:bg-[#FF62C4]/10 dark:text-[#FF62C4]" },
  waiting: { dot: "bg-muted-foreground/50", ink: "text-muted-foreground", badge: "bg-foreground/5 text-muted-foreground" },
  // T3's error color follows the theme and turns pink in some, too close to review.
  failed: { dot: "bg-red-600 dark:bg-red-500", ink: "text-red-700 dark:text-red-400", badge: "bg-red-600/10 text-red-700 dark:bg-red-500/10 dark:text-red-400" },
};
