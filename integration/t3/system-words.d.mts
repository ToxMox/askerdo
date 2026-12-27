export type SystemWords = Readonly<Record<"pc" | "other" | "key" | "erase" | "shell" | "command" | "run" | "icon", string>>;
export function isMac(platform: string | undefined): boolean;
export function wordsFor(platform: string | undefined): SystemWords;
export function computerOf(os: string | undefined, here: SystemWords): string;
