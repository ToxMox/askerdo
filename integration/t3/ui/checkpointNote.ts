// Both the MCP arguments and the projected input are untrusted. Reject the
// entire note instead of changing words that might affect a later decision.
export type CheckpointNote = {
  version: 1;
  intent: string;
  decisions: string[];
  verification: string[];
  next: string;
  open: string[];
};

const fields = ["version", "intent", "decisions", "verification", "next", "open"] as const;
const encoder = new TextEncoder();

const unsafe = [
  // Paths, links, mail, hosts, code fences, shell operators and command lines.
  /[\\/\u2044\u2215@<>\x60$|;&=]/u,
  /\b(?:https?|file|data|mailto|javascript|vscode|ssh|t3|codex):\S|(?:^|\s)[a-z]:\S|\b(?:localhost|www)\b/i,
  /[\p{L}\p{N}_-]\.\p{L}{2,}|\b(?:\d{1,3}\.){3}\d{1,3}\b/u,
  /(?:^|\s)--[a-z]|\b(?:npm|pnpm|npx|yarn|bun|sudo|bash|pwsh|powershell|curl|wget|cmd|python\d*|rm|chmod)\s+\S/i,
  /\bgit\s+(?:add|branch|checkout|clone|commit|diff|fetch|log|merge|pull|push|rebase|reset|restore|status|switch)\b/i,
  /\bnode\s+-|\b(?:Get|Set|Start|Stop|Invoke|Remove|New|Write|Read|Copy|Move)-(?:Item|ChildItem|Content|Process|Command|WebRequest|RestMethod|Object|Host)\b/i,
  // Credential-like values and assignments.
  /\bbearer\s+\S|\bbasic\s+[\w.+-]{12,}|\b(?:password|passphrase|secret|token|authorization|api[-_ ]?key|private[-_ ]?key|cookie)\s*:/i,
  /\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|eyJ)[a-z0-9_-]{4,}|-----BEGIN\b/i,
  // Provider and board identities, UUIDs, access tickets and opaque keys.
  /\b(?:thread|session|provider|run|message|track|board|lease|record|project|environment|worker|account|user|request|ticket)(?:[-_ ]?(?:id|key|seq))?[_:][\w-]+/i,
  /\b(?:id|key|uuid|ticket|lease|\w+[-_ ]?(?:id|key|seq))\s*:\s*\S/i,
  /\b(?:thread|session|run|message|track|board|lease|record|project|environment|worker|account|request|ticket|t3)-[\w-]+/i,
  /\b(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{16,128})\b/i,
  /\b(?=\w{0,7}\d)[0-9a-hjkmnp-tv-z]{8}\b|\b(?=[a-z0-9_-]{24,}\b)(?=[a-z0-9_-]*\d)[a-z0-9_-]*[a-z]/i,
];

// Limit before normalizing. A single Unicode scalar can use two UTF-16 units.
function line(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 640 || value.trim() !== value ||
      Array.from(value).length > 320 || /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value)) return false;
  const normalized = value.normalize("NFKC");
  return !unsafe.some(pattern => pattern.test(normalized));
}

function dataField(value: object, key: string) {
  const field = Object.getOwnPropertyDescriptor(value, key);
  return !!field?.enumerable && "value" in field;
}

function lines(value: unknown): value is string[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > 5 || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    if (!dataField(value, String(i)) || !line(value[i])) return false;
  }
  return true;
}

export function isCheckpointNote(input: unknown): input is CheckpointNote {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const proto = Object.getPrototypeOf(input);
  if ((proto !== null && proto !== Object.prototype) || Reflect.ownKeys(input).length !== fields.length ||
      !fields.every(key => dataField(input, key))) return false;
  const note = input as Record<string, unknown>;
  return note.version === 1 && line(note.intent) && line(note.next) && lines(note.decisions) &&
    lines(note.verification) && lines(note.open) && encoder.encode(JSON.stringify(note)).byteLength <= 4096;
}
