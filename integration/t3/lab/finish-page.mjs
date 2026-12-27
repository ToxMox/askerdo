// What the finish check reads on the page: T3's own web client with the AskerDo panel, in a hidden window.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDesktop, steps } from '../ui/installed-desktop.mjs';

const own = {
  ...steps,
  strip: async (_, h) => { await h.until('band', () => h.query('[data-askerdo-strip]'), 60000); },
  // Notes every change of what the page says about this thread, until it is read back.
  watch: async ({ title }) => {
    window.finishStop?.();
    const flat = node => (node?.innerText ?? '').replace(/\s+/g, ' ').trim();
    const asks = /\b(pair(ed|ing)? (it |this chat )?again|reconnect (this|to)|not connected to a board|has to be paired|pick (it|this|the track|the handoff) (back )?up|resume the handoff|another session holds|connect one from help|connected without a track|connection ended)\b/i;
    const look = () => {
      const strip = document.querySelector('[data-askerdo-strip]'), pane = document.querySelector('aside[aria-label="AskerDo"]');
      const words = [flat(strip), pane?.innerText ?? '', ...[...document.querySelectorAll('[data-slot^="toast"], [data-askerdo-finished], [data-askerdo-moved-board]')].map(flat)].join('\n');
      return { here: (document.querySelector('[data-chat-header]')?.innerText ?? '').includes(title), band: !!strip,
        work: strip?.querySelector('[data-askerdo-work]')?.getAttribute('aria-label') ?? '', shows: flat(strip?.querySelector('[data-askerdo-work]')),
        agents: strip?.querySelector('[data-askerdo-agents]')?.getAttribute('aria-label') ?? '', trouble: flat(strip?.querySelector('[data-askerdo-trouble]')),
        notice: flat(strip?.querySelector('[data-askerdo-line-notice]')), panel: !!pane, track: flat(pane?.querySelector('[data-askerdo-switcher]')),
        link: pane?.querySelector('[data-askerdo-connection]')?.dataset.askerdoConnection ?? '', asks: asks.exec(words)?.[0] ?? '' };
    };
    const rows = window.finishRows = [], started = performance.now();
    const note = () => {
      const now = look(), text = JSON.stringify(now);
      if (rows.at(-1)?.text !== text) rows.push({ at: Math.round(performance.now() - started), text, ...now });
    };
    const observer = new MutationObserver(note), timer = setInterval(note, 60);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    window.finishStop = () => { observer.disconnect(); clearInterval(timer); note(); window.finishStop = undefined; return Math.round(performance.now() - started); };
    note();
  },
  latest: async () => { const { text, ...row } = window.finishRows.at(-1); return row; },
  watched: async () => { const ms = window.finishStop?.() ?? 0; return { ms, rows: (window.finishRows ?? []).map(({ text, ...row }) => row) }; },
  panel: async ({ open }, h) => {
    if (!!h.pane() !== open) (await h.until('panel button', () => h.query('[data-askerdo-strip] [data-askerdo-toggle]'), 30000)).click();
    await h.until(open ? 'panel' : 'closed panel', () => !!h.pane() === open);
    await h.settle();
  },
  // The Now view: the task in hand and the agents, as a person reads them.
  now: async (_, h) => {
    await steps.view({ name: 'Now' }, h);
    await new Promise(done => setTimeout(done, 400));
    const flat = node => node.innerText.replace(/\s+/g, ' ').trim();
    return { track: flat(h.pane().querySelector('[data-askerdo-switcher]') ?? h.pane()), tasks: [...h.pane().querySelectorAll('article[data-askerdo-task]')].map(n => n.dataset.askerdoTask + ' ' + flat(n).slice(0, 80)),
      agents: [...h.pane().querySelectorAll('[data-askerdo-agent]')].map(n => ({ state: n.dataset.askerdoAgent, text: flat(n).slice(0, 120) })), text: flat(h.pane()) };
  },
  chatCard: async ({ id, timeout = 12000 }, h) => {
    const find = () => [...document.querySelectorAll('[data-askerdo-card-place="chat"][data-askerdo-board-question="' + id + '"]')].find(n => n.getClientRects().length);
    const card = await h.until('card', find, timeout).catch(() => undefined);
    return card ? { shown: true, send: card.querySelector('[data-askerdo-send]')?.innerText.trim() ?? '', text: card.innerText.replace(/\s+/g, ' ').trim() } : { shown: false };
  },
  pick: async ({ id, letter }, h) => {
    const card = () => [...document.querySelectorAll('[data-askerdo-card-place="chat"][data-askerdo-board-question="' + id + '"]')].find(n => n.getClientRects().length);
    (await h.until('answer', () => card()?.querySelector('[data-askerdo-option="' + letter + '"]:not(:disabled)'))).click();
    await h.settle();
  },
  confirm: async ({ id }, h) => {
    (await h.until('send', () => document.querySelector('[data-askerdo-card-place="chat"][data-askerdo-board-question="' + id + '"] [data-askerdo-send]:not(:disabled)'))).click();
    await h.settle();
  },
  // T3's own choice of what a message does while the thread works, read again after a reload.
  followUp: async ({ setting }) => {
    const key = 't3code:client-settings:v1';
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), followUpBehavior: setting }));
  },
  go: async ({ to, title }, h) => {
    location.hash = '#/' + to;
    await h.until('the other thread', () => h.query('[data-chat-header]')?.innerText.includes(title), 30000);
  },
  // A question that is over, as its reply shows it, and what the user's message says about the answer.
  settled: async ({ id, token }, h) => {
    await h.settle();
    const seen = [...document.querySelectorAll('[data-askerdo-card-place="chat"][data-askerdo-board-question="' + id + '"], [data-askerdo-settled][data-askerdo-board-question="' + id + '"]')].filter(n => n.getClientRects().length && !n.closest('aside'));
    const card = seen[0], flat = node => node.innerText.replace(/\s+/g, ' ').trim();
    return { cards: seen.length, text: card ? flat(card).slice(0, 300) : '', send: !!card?.querySelector('[data-askerdo-send]:not(:disabled)'),
      receipts: [...document.querySelectorAll('[data-askerdo-typed] li')].map(flat).filter(text => text.includes(token) || text.includes(id)) };
  },
  text: async () => document.body.innerText.slice(0, 4000),
};
const shell = `({ window }) => ({ view: () => window.webContents, async tell({ width, height, picture, reload, release, hold = 0 }) {
  if (release) return void (window.holdReads = 0);
  if (reload) window.holdReads = Date.now() + hold;
  if (reload) return void await new Promise(done => { window.webContents.once('did-finish-load', done); window.webContents.reload(); });
  window.webContents.setBackgroundThrottling(false);
  window.setContentSize(width, height);
  if (!picture) return;
  await window.webContents.capturePage(undefined, { stayHidden: true });
  await new Promise(done => setTimeout(done, 700));
  return (await window.webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64');
} })`;

export async function openPage(pc, threadId, { dist, electron, pictures }) {
  const desktop = await openDesktop(pc, { threadId, dist, token: pc.web, port: 'any', name: 'page', electron, steps: own, extend: { shell }, life: 1500000 });
  const size = { width: 1360, height: 900 };
  await desktop.tell(size);
  return { step: desktop.step, close: desktop.close, reload: hold => desktop.tell({ reload: true, hold }), release: () => desktop.tell({ release: true }), async picture(name) {
    if (pictures) writeFileSync(join(pictures, name + '.png'), Buffer.from(await desktop.tell({ ...size, picture: true }), 'base64'));
  } };
}
