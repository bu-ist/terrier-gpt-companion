#!/usr/bin/env node
/**
 * Two browser windows, one panel each. Every read, capture, pick, post, and
 * queued ask stays in the window (Chrome) or tab (Safari dock) it came from,
 * and one window's question never runs over the other's in the shared
 * TerrierChat tab.
 *
 * Loads the real worker (bundled into one script, as the Safari build does)
 * against a fake `chrome` with two windows, window 2 focused last.
 *
 *     node tools/test-windows.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { bundleWorker } = await import(pathToFileURL(join(ROOT, 'tools/build.mjs')).href);
const { scopeKey, scopeOfTab, inScope } = await import(pathToFileURL(join(ROOT, 'lib/scope.js')).href);

let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok' : 'FAIL'}    ${name}`);
  if (!ok) failures += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ scope.js
check('a window scope keys by window', scopeKey({ windowId: 3 }) === 'w3');
check('a tab scope keys by tab', scopeKey({ tabId: 9 }) === 't9');
check('no scope keys as the shared list', scopeKey(null) === '');
check('Chrome scopes a tab to its window', JSON.stringify(scopeOfTab({ id: 5, windowId: 2 })) === '{"windowId":2}');
check('Safari scopes a tab to itself', JSON.stringify(scopeOfTab({ id: 5, windowId: 2 }, { perTab: true })) === '{"tabId":5}');
check('a tab in another window is not in scope', !inScope({ windowId: 1 }, { tabId: 21, windowId: 2 }));
check('another tab is not in a dock scope', !inScope({ tabId: 11 }, { tabId: 12, windowId: 1 }));

// ---------------------------------------------------------- a fake browser
const ORIGIN = 'https://terriergpt.bu.edu';
const tabs = [
  { id: 11, windowId: 1, active: true, url: 'https://one.example/ticket', title: 'Window one' },
  { id: 12, windowId: 1, active: false, url: 'https://one.example/other', title: 'Window one, other tab' },
  { id: 21, windowId: 2, active: true, url: 'https://two.example/page', title: 'Window two' },
];
const FOCUSED = 2;
let nextTab = 90;

const listeners = {};
const on = (name) => ({ addListener: (fn) => { (listeners[name] ??= []).push(fn); }, removeListener: () => {} });
const store = (seed = {}) => {
  const data = { ...seed };
  return {
    data,
    get: async (k) => {
      if (typeof k === 'string') return { [k]: data[k] };
      if (Array.isArray(k)) return Object.fromEntries(k.map((x) => [x, data[x]]));
      if (k && typeof k === 'object') return Object.fromEntries(Object.entries(k).map(([x, v]) => [x, data[x] ?? v]));
      return { ...data };
    },
    set: async (o) => { Object.assign(data, o); },
    remove: async (k) => { for (const x of [].concat(k)) delete data[x]; },
    onChanged: on('storage'),
  };
};

const calls = { scripts: [], badges: [], askOrder: [], opened: [], stops: [], running: null, openFails: null };
const session = store();
const chrome = {
  runtime: {
    onInstalled: on('installed'), onStartup: on('startup'), onMessage: on('message'),
    connectNative: () => { throw new Error('no host in tests'); },
    getManifest: () => ({ host_permissions: [] }),
  },
  storage: { session, sync: store(), local: store() },
  sidePanel: {
    setPanelBehavior: async () => {},
    // Chrome only opens the panel inside the user gesture: record each call as it happens.
    open: (options) => {
      calls.opened.push(options);
      const fail = calls.openFails;
      calls.openFails = null;
      return fail ? Promise.reject(new Error(fail)) : Promise.resolve();
    },
  },
  action: {
    onClicked: on('action'),
    setBadgeText: async (o) => { calls.badges.push(o); },
    setBadgeBackgroundColor: async () => {},
  },
  contextMenus: { onClicked: on('menus'), removeAll: (cb) => cb?.(), create: () => {} },
  commands: { onCommand: on('commands') },
  omnibox: { onInputChanged: on('omniChanged'), onInputEntered: on('omniEntered'), setDefaultSuggestion: () => {} },
  alarms: { create: () => {}, onAlarm: on('alarm') },
  permissions: { contains: async () => true },
  windows: {
    getCurrent: async () => ({ id: FOCUSED }),
    getLastFocused: async () => ({ id: FOCUSED }),
    update: async () => {},
    onRemoved: on('windowsRemoved'),
    onFocusChanged: on('windowsFocus'),
    WINDOW_ID_NONE: -1,
  },
  tabs: {
    onUpdated: on('tabsUpdated'), onActivated: on('tabsActivated'), onRemoved: on('tabsRemoved'),
    query: async (q = {}) => tabs.filter((t) =>
      (q.active === undefined || t.active === q.active) &&
      (q.windowId === undefined || t.windowId === q.windowId) &&
      (!(q.lastFocusedWindow || q.currentWindow) || t.windowId === FOCUSED) &&
      (q.url === undefined || t.url.startsWith(q.url.replace(/\*$/, '')))),
    get: async (id) => {
      const tab = tabs.find((t) => t.id === id);
      if (!tab) throw new Error('No tab');
      return tab;
    },
    create: async ({ url, windowId }) => {
      const tab = { id: nextTab++, windowId: windowId ?? FOCUSED, active: false, url, status: 'complete' };
      tabs.push(tab);
      return tab;
    },
    update: async () => ({}),
    sendMessage: async (tabId, message) => {
      if (message.type === 'TG_PING') return { ok: true, signedIn: true };
      if (message.type === 'TG_ASK_AND_WAIT') {
        calls.askOrder.push(`start ${message.payload.askId}`);
        calls.running = message.payload.askId;
        await sleep(60);
        calls.running = null;
        calls.askOrder.push(`end ${message.payload.askId}`);
        return { ok: true, text: `answer for ${message.payload.askId}` };
      }
      if (message.type === 'TG_STOP_GENERATION') {
        // Like content/composer.js: a stop for another ask is ignored.
        calls.stops.push(message.payload?.askId ?? null);
        if (message.payload?.askId && message.payload.askId !== calls.running) return { ok: false };
        calls.stopped = (calls.stopped || 0) + 1;
        return { ok: true };
      }
      return { ok: true };
    },
  },
  scripting: {
    executeScript: async (opts) => {
      calls.scripts.push(opts);
      const tab = tabs.find((t) => t.id === opts.target.tabId);
      if (opts.func?.name === 'extractFromPage') {
        return [{ result: { title: tab.title, url: tab.url, host: new URL(tab.url).host, selection: '', pageText: `Text of ${tab.title}. `.repeat(20), truncated: false, ticket: null } }];
      }
      if (opts.func?.name === 'postJournalInPage') return [{ result: { ok: true, number: 'INC0000001', confirmed: true } }];
      return [{ result: undefined }];
    },
  },
};

const sandbox = { chrome, console, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, structuredClone };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const worker = bundleWorker(join(ROOT, 'service-worker.js'));
let loadError = null;
try {
  vm.runInContext(worker, sandbox, { filename: 'service-worker.js' });
} catch (error) {
  loadError = error;
}
check(`the Chrome worker loads${loadError ? ` (${loadError.message})` : ''}`, !loadError);

const send = (message) => new Promise((resolve) => {
  listeners.message[0](message, {}, resolve);
});

// ---------------------------------------------------------- reading the page
const one = await send({ type: 'TG_READ_ACTIVE_TAB', scope: { windowId: 1 } });
check('the panel can match a queued question to the tab it read', one?.tab?.id === 11);
check('window 1 reads its own page while window 2 is focused', one?.page?.url === 'https://one.example/ticket');
const two = await send({ type: 'TG_READ_ACTIVE_TAB', scope: { windowId: 2 } });
check('window 2 reads its own page', two?.page?.url === 'https://two.example/page');
const docked = await send({ type: 'TG_READ_ACTIVE_TAB', scope: { tabId: 12 } });
check('a docked panel reads its own tab, even in the background', docked?.page?.url === 'https://one.example/other');
const unscoped = await send({ type: 'TG_READ_ACTIVE_TAB' });
check('no scope (menu app, iOS popup) still means the focused window', unscoped?.page?.url === 'https://two.example/page');

// ----------------------------------------------------------------- context
await listeners.menus[0]({ menuItemId: 'tg-capture-link', linkUrl: 'https://two.example/link' }, tabs[2]);
check('a link captured in window 2 goes to window 2', (session.data['captures:w2'] || []).length === 1);
check('and not to window 1', !(session.data['captures:w1'] || []).length);
check('nor to one list every window shares', !(session.data.captures || []).length);

await listeners.menus[0]({ menuItemId: 'tg-open-panel' }, tabs[2]);
check('a re-read names the window it is for', session.data.reread?.windowId === 2 && session.data.reread?.tabId === 21);

await listeners.omniEntered[0]('What is this page?');
check('a queued ask names its window', session.data.pendingAsk?.windowId === FOCUSED && session.data.pendingAsk?.tabId === 21);

// ------------------------------------------------------------ pick and post
calls.scripts.length = 0;
await send({ type: 'TG_PICK', scope: { windowId: 1 } });
check('Pick arms the page in the panel\'s window', calls.scripts.some((s) => s.files?.includes('content/picker.js') && s.target.tabId === 11));
check('and not the focused window\'s page', !calls.scripts.some((s) => s.files?.includes('content/picker.js') && s.target.tabId === 21));

calls.scripts.length = 0;
const posted = await send({ type: 'TG_POST_JOURNAL', scope: { windowId: 1 }, payload: { field: 'work_notes', text: 'Checked the queue.', expectNumber: 'INC0000001' } });
check('a post goes to the ticket in the panel\'s window', posted?.ok && calls.scripts.some((s) => s.func?.name === 'postJournalInPage' && s.target.tabId === 11));

// ----------------------------------------------------------------- badges
calls.badges.length = 0;
await session.set({ 'captures:w1': [{ id: 'x', enabled: true, body: 'a' }, { id: 'y', enabled: true, body: 'b' }] });
for (const fn of listeners.storage || []) fn({ 'captures:w1': { newValue: [] } }, 'session');
await sleep(20);
const badge = (tabId) => calls.badges.filter((b) => b.tabId === tabId).at(-1)?.text;
check('each window\'s badge counts its own context', badge(11) === '2' && badge(21) === '1');

// ------------------------------------------------------------------- asking
const closed = await send({ type: 'TG_SESSION' });
check('a closed TerrierChat tab is not reported as signed out', closed.connection === 'closed' && !closed.known);
const changed = await send({
  type: 'TG_ASK', scope: { windowId: 1 },
  payload: { askId: 'reviewed', instruction: 'Review?', captures: [], destination: { instance: 'test', agentId: null, newChatPerSend: true } },
});
check('a different environment than the preview blocks delivery', changed.reason === 'destination-changed' && !calls.askOrder.length);
calls.askOrder.length = 0;
const pending = Promise.all([
  send({ type: 'TG_ASK', scope: { windowId: 1 }, payload: { instruction: 'One?', captures: [], askId: 'ask-one' } }),
  send({ type: 'TG_ASK', scope: { windowId: 2 }, payload: { instruction: 'Two?', captures: [], askId: 'ask-two' } }),
]);
await chrome.storage.sync.set({ instance: 'test' });
const asks = await pending;
check('switching to Test after submission does not reroute either question', asks.every((item) => item.instance === 'prod'));
await chrome.storage.sync.set({ instance: 'prod' });
const connected = await send({ type: 'TG_SESSION' });
check('a responsive signed-in tab reports both connection and sign-in', connected.connection === 'connected' && connected.known && connected.signedIn);
check('each window gets its own answer', asks[0]?.text === 'answer for ask-one' && asks[1]?.text === 'answer for ask-two');
check('the second question waits for the first in the TerrierChat tab',
  calls.askOrder.join(',') === 'start ask-one,end ask-one,start ask-two,end ask-two');

calls.stopped = 0;
await send({ type: 'TG_STOP_GENERATION', payload: { askId: 'someone-else' } });
check('Stop does not stop another window\'s answer', calls.stopped === 0);

// ------------------------------------------- Stop reaches the ask, wherever it is
// Safari unloads the worker mid-answer: its memory of the running ask is gone,
// so Stop forwards the ask id and the TerrierChat tab decides.
calls.stops.length = 0;
await send({ type: 'TG_STOP_GENERATION', payload: { askId: 'ask-after-restart' } });
check('Stop forwards its ask id even when the worker has no running ask in memory', calls.stops.includes('ask-after-restart'));

calls.askOrder.length = 0;
const runningOne = send({ type: 'TG_ASK', scope: { windowId: 1 }, payload: { instruction: 'One?', captures: [], askId: 'ask-run' } });
const queuedTwo = send({ type: 'TG_ASK', scope: { windowId: 2 }, payload: { instruction: 'Two?', captures: [], askId: 'ask-queued' } });
await sleep(10);
await send({ type: 'TG_STOP_GENERATION', payload: { askId: 'ask-queued' } });
const [ranOne, ranTwo] = await Promise.all([runningOne, queuedTwo]);
check('Stop on a queued ask cancels it before it reaches the TerrierChat tab', ranTwo?.reason === 'generation-stopped' && !calls.askOrder.includes('start ask-queued'));
check('and the ask ahead of it still finishes', ranOne?.text === 'answer for ask-run');

// ------------------------------------------- panel opens inside the user gesture
const opensNow = (name, fire) => {
  const before = calls.opened.length;
  const done = fire();
  check(`${name} opens the panel before awaiting anything`, calls.opened.length === before + 1);
  return done;
};
await opensNow('Open TerrierChat panel (context menu)', () => listeners.menus[0]({ menuItemId: 'tg-open-panel' }, tabs[2]));
check('the re-read is still written for that window', session.data.reread?.windowId === 2);
await opensNow('Open this page in TerrierChat (context menu)', () => listeners.menus[0]({ menuItemId: 'tg-capture-page' }, tabs[0]));
await opensNow('Ask TerrierChat about the selection (context menu)', () => listeners.menus[0]({ menuItemId: 'tg-ask-selection' }, tabs[2]));
await opensNow('the capture-page shortcut', () => listeners.commands[0]('capture-page', tabs[2]));
await opensNow('the send-capture shortcut', () => listeners.commands[0]('send-capture', tabs[2]));
check('a shortcut-queued ask still names its window', session.data.pendingAsk?.windowId === 2);
check('a queued ask remembers its original page', session.data.pendingAsk?.tabURL === tabs[2].url);
check('a queued ask carries when it was queued', Number.isFinite(session.data.pendingAsk?.at));
// The omnibox event carries no tab: the worker opens in the last focused window it knows.
await opensNow('the omnibox keyword', () => listeners.omniEntered[0]('What is this page?'));
check('the omnibox opens the panel in the focused window', calls.opened.at(-1)?.windowId === FOCUSED);
for (const fn of listeners.windowsFocus || []) fn(1);
await opensNow('the omnibox keyword after focusing window 1', () => listeners.omniEntered[0]('And this one?'));
check('the omnibox follows the window focus moved to', calls.opened.at(-1)?.windowId === 1);
check('and its queued ask names that window', session.data.pendingAsk?.windowId === 1);
for (const fn of listeners.windowsFocus || []) fn(chrome.windows.WINDOW_ID_NONE);
await opensNow('the omnibox keyword after Chrome lost focus', () => listeners.omniEntered[0]('Still there?'));
check('losing focus to another app keeps the last window', calls.opened.at(-1)?.windowId === 1);
for (const fn of listeners.windowsFocus || []) fn(FOCUSED);

calls.scripts.length = 0;
calls.openFails = '`sidePanel.open()` may only be called in response to a user gesture.';
await listeners.menus[0]({ menuItemId: 'tg-open-panel' }, tabs[2]);
const toastText = calls.scripts.find((s) => s.func?.name === 'showToast')?.args?.[0] || '';
check('a panel that fails to open says so, not "cannot read this page"',
  Boolean(toastText) && !toastText.includes('cannot read this kind of page') && /panel/i.test(toastText));

// --------------------------------------------- closed windows and tabs let go
await session.set({ 'answers:w2': [], 'drafts:w2': {}, 'answers:t12': [], 'drafts:t12': {} });
await session.set({ 'captures:w2': [{ id: 'x', enabled: true, body: 'a' }], 'captures:t12': [{ id: 'y', enabled: true, body: 'b' }] });
for (const fn of listeners.windowsRemoved || []) fn(2);
for (const fn of listeners.tabsRemoved || []) fn(12, { windowId: 1, isWindowClosing: false });
await sleep(10);
check('closing a window drops its context', !('captures:w2' in session.data));
check('closing a tab drops its docked context', !('captures:t12' in session.data));
check('closing a panel scope also releases its answers and drafts',
  ['answers:w2', 'drafts:w2', 'answers:t12', 'drafts:t12'].every((key) => !(key in session.data)));

// ------------------------------------------------------------- the panel
const panel = readFileSync(join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
check('the panel learns its own window', panel.includes('chrome.windows.getCurrent()'));
check('every message to the worker carries the panel\'s scope', /chrome\.runtime\.sendMessage\(scope \? \{ \.\.\.message, scope \}/.test(panel));
check('tab switches in other windows do not refresh this panel', /onActivated\.addListener\(\(info\) => \{\s*if \(isMine\(/.test(panel));
check('another window\'s pick is ignored', panel.includes("/^TG_PICK/.test(message?.type || '') && !isMine("));
check('another ask\'s streamed text is never shown', !panel.includes('|| !live.id'));
check('only the asking window takes a queued ask', panel.includes('!isMine(DOCKED ? { tabId: target.tabId } : target)'));
check('context is kept per window', panel.includes('loadScoped(scopeKey(await scopeReady))'));
check('the panel ignores a queued ask older than two minutes', /pendingAsk\.at[\s\S]{0,80}PENDING_ASK_MAX_MS/.test(panel));

console.log(failures ? `\n${failures} failing.` : '\nAll window tests passed.');
process.exit(failures ? 1 : 0);
