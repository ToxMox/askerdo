export const ASK_MAX: number;
export function longAsk(id: string, ask: string): string;
export function answerLine(label: string, token: string, option: string, note: string, amended?: boolean): string | null;
export function questionChangeLine(label: string, action: string, detail: string): string | null;
