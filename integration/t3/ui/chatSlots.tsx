import { createContext, use, type ReactNode } from "react";
import { commandMenu } from "./commands";

// What the open chat gives T3's message box. Apart from ChatHost.tsx, so the box loads none of the panel.
export const Strip = createContext<ReactNode>(null);
export const Rings = createContext<ReactNode>(null);
export const Commands = createContext(false);

export const AskerDoStrip = () => use(Strip);
export const AskerDoLimits = () => use(Rings);
export function useAskerDoCommands<T extends { name: string }>(commands: readonly T[], query: string | undefined) {
  return use(Commands) ? commandMenu(commands, query) : commands;
}
