// Numbers, times and spans as every card and tab writes them.
export const formatNumber = (value: number) => value.toLocaleString();
export const percent = (n: number, max: number) => Math.min(100, Math.max(0, n / max * 100));
export const clock = (at: number) => new Date(at).toLocaleString(undefined,
  { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export function duration(ms: number) {
  if (ms < 60000) return "<1m";
  const min = Math.floor(ms / 60000);
  const hr = Math.floor(min / 60);
  return hr >= 24 ? Math.floor(hr / 24) + "d " + hr % 24 + "h" :
    hr > 0 ? hr + "h " + min % 60 + "m" : min + "m";
}
// A flag such as --live stays whole at a line's end: a browser breaks after each of its dashes.
export const wholeFlags = (text: string) => text.replace(/(?<=^|\s)-{1,2}(?=\w)/g, dashes => dashes.replaceAll("-", "-\u2060"));
export const age = (at?: number | null) => at != null && at <= Date.now() ? duration(Date.now() - at) : null;

// A key or password in a command or an agent's words.
const secret = /\b(?:Bearer\s+\S+|sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|xox[a-z]-[\w-]{10,}|AKIA[A-Z0-9]{12,}|t3-[0-9a-f]{64}|[a-f0-9]{40,}|eyJ[\w-]{10,}\.[\w.-]+)|((?:password|passwd|secret|token|api[_-]?key)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi;
export const maskSecrets = (text: string) => text.replace(secret, (_, name?: string) => (name ?? "") + "\u2022\u2022\u2022\u2022");
