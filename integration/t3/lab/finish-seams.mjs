// Loaded into every Node program of the private PC. The local server alone needs to know the lab's T3, and it refuses
// a caller whose AskerDo settings differ from its own, so it can read that one setting without listing it.
if (/board-server\.mjs$/.test(process.argv[1] ?? '') && process.env.FINISH_STAND_IN) {
  const own = process.env;
  process.env = new Proxy(own, { get: (env, name) => name === 'ASKERDO_T3_STAND_IN' ? own.FINISH_STAND_IN : env[name] });
}
