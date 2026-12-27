// One freshness table for the owner and worker usage readers, in the record
// shapes T3 v0.1.16 projects. Times are offsets from now. The turn starts
// at -10000. A compaction completes at -500 and replaced the count 7000.
export const turnStart = -10000;
export const compactionEnd = -500;
export const compactedCount = 7000;
export const freshnessCases = [
  { name: 'a count measured during the turn', drivers: { codex: true, antigravity: true }, at: -1000, tokens: 7000 },
  { name: 'a count from before the turn', drivers: { codex: false, antigravity: false }, at: -20000, tokens: 7000 },
  // ACP stamps the leg with the turn start when it carries the last count.
  { name: 'a count stamped at the turn start', drivers: { codex: true, antigravity: false }, at: turnStart, tokens: 7000 },
  { name: 'a count from the future', drivers: { codex: false, antigravity: false }, at: 5000, tokens: 7000 },
  { name: 'a count older than two minutes', drivers: { codex: false, antigravity: false }, at: -130000, start: -140000, tokens: 7000 },
  { name: 'a count from before the compaction', drivers: { codex: false, antigravity: false }, at: -1000, tokens: 7000, compacted: true },
  // ACP may republish the replaced count with a new stamp. Codex stamps only measurements.
  { name: 'the replaced count stamped after the compaction', drivers: { codex: true, antigravity: false }, at: -100, tokens: 7000, compacted: true },
  { name: 'a new count after the compaction', drivers: { codex: true, antigravity: true }, at: -100, tokens: 2000, compacted: true },
];
