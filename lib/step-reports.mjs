// Claude can start a tool while the model is still streaming its usage.
// Only a tool that finishes before its own report should ever wait. The
// deadline is shared by sibling tools from one step, never by other agents.
export function stepReports(waitMs = 150) {
  if (!Number.isSafeInteger(waitMs) || waitMs < 1 || waitMs > 250) throw new RangeError('Invalid report wait');
  const active = new Map();
  return {
    start(agentId) {
      // Retire a previous callback without binding its readers to a later step.
      active.get(agentId)?.close(false);
      let resolve;
      const reported = new Promise(done => { resolve = done; });
      let timer;
      const entry = {
        close(ready) {
          if (active.get(agentId) !== entry) return;
          active.delete(agentId);
          clearTimeout(timer);
          resolve(ready);
        },
        wait() {
          if (active.get(agentId) === entry && !timer) timer = setTimeout(() => entry.close(false), waitMs);
          return reported;
        },
      };
      active.set(agentId, entry);
      return entry.close;
    },
    // Capture at tool start, call the returned function only after the tool
    // has completed. A missing step or a completed report costs no timer.
    capture(agentId) {
      return active.get(agentId)?.wait;
    },
  };
}
