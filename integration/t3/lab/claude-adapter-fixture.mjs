// The provider settings and model list a private T3 starts with.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Opus 5.6 unless the run names another. 5.5 stays selectable for a comparison.
export const MODELS = Object.freeze(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5']);
export const MODEL = process.env.ASKERDO_CLAUDE_FIXTURE_MODEL || MODELS[0];
if (!MODELS.includes(MODEL)) throw new Error('ASKERDO_CLAUDE_FIXTURE_MODEL must be one of ' + MODELS.join(', '));

// Nightly 6587 bundles a list without 5.6 and learns it from T3's published
// one. The labs refuse outside calls, so they save these entries of that list
// where the server caches it, so T3 knows each model's options and window.
const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode', 'ultrathink'];
const profile = (fast = false) => ({
  capabilities: { optionDescriptors: [
    { id: 'effort', label: 'Reasoning', type: 'select', promptInjectedValues: ['ultrathink'],
      options: efforts.map(id => ({ id, label: id, ...(id === 'medium' ? { isDefault: true } : {}) })) },
    ...(fast ? [{ id: 'fastMode', label: 'Fast Mode', type: 'boolean' }] : []),
  ] },
  adapter: { claudeCode: { effortMap: { ultracode: 'xhigh', ultrathink: null }, fixedContextWindowTokens: 1000000 } },
});
export const catalog = Object.freeze({
  version: 1, updatedAt: '2026-12-21T19:30:00Z', currentModels: { claudeAgent: [...MODELS] },
  providers: { claudeAgent: {
    defaults: { chat: MODELS[0] },
    profiles: { 'opus-5-6': profile(), 'sonnet-5-6': profile(), 'opus-5-5': profile(true) },
    models: MODELS.map(slug => ({ slug, name: slug, status: 'current', profile: slug.slice('claude-'.length) })),
  } },
});
export function saveCatalog(base) {
  writeFileSync(join(base, 'userdata/model-manifest.json'), JSON.stringify({ fetchedAtMs: Date.now(), manifest: catalog }), { flag: 'wx' });
}
// T3 refuses an option the model does not list, and Opus 5.6 lists no fastMode.
export const DELEGATE_OPTIONS = Object.freeze({ effort: 'high', ultracode: false });
export const WINDOW = '433000';
// T3 tokenizes launch arguments like a shell; single quotes keep a Windows path whole.
export function launchArgs(pluginRoot) {
  if (/['\s]/.test(pluginRoot)) throw new Error('Plugin path must hold no quote or space');
  return "--plugin-dir '" + pluginRoot + "'";
}

// Only the Claude instance runs; every other driver is off and no update check runs.
export function t3Settings({ binaryPath, homePath, pluginRoot, window, compact = false }) {
  const disabled = ['codex', 'cursor', 'muse', 'pi', 'opencode', 'antigravity'];
  return {
    enableProviderUpdateChecks: false, defaultModelSelection: { instanceId: 'claudeAgent', model: MODEL },
    providerInstances: {
      ...Object.fromEntries(disabled.map(driver => [driver, { driver, enabled: false }])),
      claudeAgent: { driver: 'claudeAgent', enabled: true, usageAccess: 'denied', environment: [],
        config: { binaryPath, homePath, launchArgs: launchArgs(pluginRoot) +
          (compact ? ` --settings '${JSON.stringify({ autoCompactEnabled:true })}'` : ''), customModels: [],
          ...(window ? { autoCompactWindow: window } : {}) } },
    },
  };
}

