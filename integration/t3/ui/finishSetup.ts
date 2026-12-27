import type { ReviewMinutes, ReviewSelection } from "./reviewSelection";

// The installed finish helper, which a T3 terminal runs. The setup reads the two
// pins from the built panel to find the connector and the helper it needs.
type File = { contents: string; truncated: boolean; exists?: boolean | undefined };
export type TerminalTarget = { cwd: string; env: Record<string, string> };
export type TerminalHost = {
  configPath: string;
  nativeBoard: string;
  nativeFinish: string;
  open: (target: TerminalTarget, signal: AbortSignal) => Promise<boolean>;
};
export type Read = (path: string, signal: AbortSignal) => Promise<File>;
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
// Support the default local Windows installation only. Derive this root
// from the primary T3 server, never a workspace, board, provider or message.
export function deploymentRoot(config: string) {
  if (typeof config !== "string") return;
  const parts = /^([a-z]:\\Users\\([a-z0-9_][a-z0-9_. -]{0,126}))\\\.t3\\userdata\\keybindings\.json$/i.exec(config);
  if (!parts || /[. ]$/.test(parts[2]!) || /^(?:public|default|all users|default user)$/i.test(parts[2]!)) return;
  return parts[1] + "\\AppData\\Local\\AskerDo-T3-Development";
}

export type CheckedFinish = {
  request: string;
  hash: string;
  start: (signal: AbortSignal) => Promise<"opened" | "changed" | "unknown">;
};
export type FinishSetup = {
  key: string;
  review: (minutes: ReviewMinutes, signal: AbortSignal) => Promise<CheckedFinish | undefined>;
};

// Browser reads check the selected installation receipt. The local launcher
// independently checks its bytes and locks every host dependency before use.
// The review host verifies the active turn and asks the operator for consent.
export function finishSetup(selection: ReviewSelection, terminal: TerminalHost, read: Read,
  current: () => boolean): FinishSetup | undefined {
  const root = deploymentRoot(terminal.configPath);
  const { nativeBoard, nativeFinish } = terminal;
  if (!root || !digest(nativeBoard) || !digest(nativeFinish) || nativeBoard === nativeFinish) return;
  const cwd = root + "\\native\\" + nativeFinish;
  const assertCurrent = (signal: AbortSignal) => {
    if (signal.aborted || !current() || terminal.nativeBoard !== nativeBoard || terminal.nativeFinish !== nativeFinish)
      throw new Error("Selection changed");
  };
  // Only the canonical receipt bytes are accepted. Replacing the binary
  // and its receipt together as the same local user is outside this check.
  function receipt(file: File) {
    if (file.exists === false || file.truncated !== false || typeof file.contents !== "string" ||
        file.contents.length > 512) return;
    let sha256: unknown;
    // Damaged bytes are an invalid receipt, not a failed read.
    try { sha256 = JSON.parse(file.contents)?.sha256; } catch { return; }
    if (digest(sha256) && file.contents === JSON.stringify({ schema: 2, operation: "finish", digest: nativeFinish, sha256 }) + "\n")
      return sha256;
  }
  async function inspect(signal: AbortSignal) {
    assertCurrent(signal);
    const file = await read(cwd + "\\installed.json", signal);
    assertCurrent(signal);
    return receipt(file);
  }
  return {
    key: JSON.stringify([selection.key, nativeBoard, nativeFinish, root]),
    async review(minutes, signal) {
      try {
        const hash = await inspect(signal);
        if (!hash) return;
        const target = await selection.target(minutes);
        assertCurrent(signal);
        let consumed = false;
        return {
          request: target.request.slice(0, 12), hash,
          async start(signal) {
            if (consumed) return "changed";
            consumed = true;
            try {
              if (await inspect(signal) !== hash) return "changed";
              assertCurrent(signal);
            } catch { return "changed"; }
            // Launching a foreground terminal is the only side effect. No
            // consent string, raw prompt or script is sent to the terminal.
            try {
              const opened = await terminal.open({ cwd, env: {
                T3CODE_TERMINAL_SHELL: cwd + "\\AskerDoT3.exe",
                ASKERDO_FINISH_LINK: target.link,
                ASKERDO_FINISH_SCOPE: target.expected,
                ASKERDO_FINISH_RUN: target.run,
                ASKERDO_FINISH_MESSAGE: target.message,
                ASKERDO_FINISH_REQUEST: target.request,
                ASKERDO_FINISH_MINUTES: String(target.minutes),
              } }, signal);
              assertCurrent(signal);
              if (opened) return "opened";
            } catch { /* A lost reply must not cause another launch. */ }
            return "unknown";
          },
        };
      } catch { return; }
    },
  };
}
