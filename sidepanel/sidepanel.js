/**
 * The side panel stays on the page you are reading.
 * A ticket is summarized in the card, the Tickets-shelf actions ask TerrierChat
 * in a background tab, and the answer is rendered here.
 */

import { INSTANCES, getSettings, setSettings } from '../lib/config.js';
import { SOURCE, compose, makeCapture, loadCaptures as loadScoped, saveCaptures as saveScoped, addCapture as addScoped, capturesKey } from '../lib/prompt.js';
import { scopeKey, inScope } from '../lib/scope.js';
import { describe } from '../lib/messages.js';
import { parseAgentId, loadAgents, addAgent, agentsFor, searchAgents, isFavorite, setFavorite } from '../lib/agents.js';
import { primaryAction, usesCatalog } from '../lib/actions.js';
import { loadLayouts, panelActions, customizeActions } from './customize.js';
import { journalForAction, postRequest, postingInstruction, splitNote, NOTE_OPEN, NOTE_CLOSE } from '../lib/journal.js';
import { renderMarkdown } from '../lib/markdown.js';
import { askTracker, newAskId, forAsk, isUsableReply } from '../lib/ask-wait.js';
import { emptyAnswer, moveAnswer, isAsking, restoredAnswer } from '../lib/answer.js';
import { pageKey, openHistory, memoryHistory } from '../lib/history.js';

const SELECTION_ID = 'auto-selection';
const SITE_CARD_ID = 'site-card';
/** Safari docks this page inside the tab (content/dock.js) instead of a side panel. */
const DOCKED = new URLSearchParams(location.search).has('dock');
// Safari: the tab this docked panel lives in, so it only answers asks queued for it.
const DOCK_TAB = Number(new URLSearchParams(location.search).get('tab')) || null;

/**
 * The part of the browser this panel belongs to: its own window in Chrome
 * (one side panel per window), its own tab when docked in Safari. Every read,
 * capture, pick, post, and queued ask is about this scope only, so two windows
 * never see or send each other's pages. See lib/scope.js.
 */
let panelScope = null;
let myCapturesKey = capturesKey('');
const scopeReady = (async () => {
  let scope = null;
  if (DOCK_TAB) {
    scope = { tabId: DOCK_TAB };
  } else {
    try {
      const win = await chrome.windows.getCurrent();
      if (Number.isInteger(win?.id)) scope = { windowId: win.id };
    } catch {}
  }
  panelScope = scope;
  myCapturesKey = capturesKey(scopeKey(scope));
  return scope;
})();

/** Whether a tab, tab event, or queued request belongs to this panel. */
function isMine({ tabId, windowId } = {}) {
  return inScope(panelScope, { tabId, windowId });
}

// This panel's own context list. The store is per scope; see lib/prompt.js.
async function loadCaptures() {
  return loadScoped(scopeKey(await scopeReady));
}
async function saveCaptures(captures) {
  return saveScoped(captures, scopeKey(await scopeReady));
}
async function addCapture(capture) {
  return addScoped(capture, scopeKey(await scopeReady));
}
let pageHistory;
let shownKey = '';
const historyReady = scopeReady.then(async (scope) => {
  try {
    pageHistory = await openHistory(scopeKey(scope));
  } catch {
    pageHistory = memoryHistory();
  }
});
/** A queued ask the panel did not pick up within this long is stale: the user has moved on. */
const PENDING_ASK_MAX_MS = 2 * 60_000;
/** One accent per action, in order, like the Mac app's dock. The primary stays scarlet. */
const ACTION_TINTS = ['azure', 'violet', 'jade', 'surf', 'ember', 'gold'];
const AVATAR_HUES = ['#8f5cfa', '#338aff', '#21cc85', '#ff7833', '#2ecced', '#cc0a21', '#ffbd38'];

const el = {
  prod: document.getElementById('instance-prod'),
  test: document.getElementById('instance-test'),
  testPill: document.getElementById('test-pill'),
  agentChip: document.getElementById('agent-chip'),
  agentChipName: document.getElementById('agent-chip-name'),
  settings: document.getElementById('settings'),
  gearMenu: document.getElementById('gear-menu'),
  sessionBadge: document.getElementById('session-badge'),
  sessionText: document.getElementById('session-text'),
  sessionDetail: document.getElementById('session-detail'),
  checkConnections: document.getElementById('check-connections'),
  chatLabel: document.getElementById('chat-label'),
  chatStatus: document.getElementById('chat-status'),
  recipesStatus: document.getElementById('recipes-status'),
  recipesDetail: document.getElementById('recipes-detail'),
  signIn: document.getElementById('sign-in'),
  openSettings: document.getElementById('open-settings'),
  menu: document.getElementById('menu'),
  agentCount: document.getElementById('agent-count'),
  agentSearch: document.getElementById('agent-search'),
  agentList: document.getElementById('agent-list'),
  agentSync: document.getElementById('agent-sync'),
  agentAdd: document.getElementById('agent-add'),
  agentForm: document.getElementById('agent-form'),
  agentLink: document.getElementById('agent-link'),
  agentName: document.getElementById('agent-name'),
  agentCancel: document.getElementById('agent-cancel'),
  card: document.getElementById('page-card'),
  kicker: document.getElementById('page-kicker'),
  title: document.getElementById('page-title'),
  meta: document.getElementById('page-meta'),
  grant: document.getElementById('grant'),
  grantText: document.getElementById('grant-text'),
  grantBtn: document.getElementById('grant-btn'),
  actions: document.getElementById('actions'),
  catalogNote: document.getElementById('catalog-note'),
  pick: document.getElementById('pick'),
  pickHint: document.getElementById('pick-hint'),
  context: document.getElementById('context'),
  clear: document.getElementById('clear'),
  capsules: document.getElementById('capsules'),
  answerLabel: document.getElementById('answer-label'),
  showHistory: document.getElementById('show-history'),
  historyDialog: document.getElementById('answer-history'),
  historyTitle: document.getElementById('history-title'),
  historyList: document.getElementById('history-list'),
  responseAgent: document.getElementById('response-agent'),
  spinner: document.getElementById('response-spinner'),
  stop: document.getElementById('stop-generation'),
  dismiss: document.getElementById('dismiss-response'),
  responseBody: document.getElementById('response-body'),
  placeholder: document.getElementById('placeholder'),
  placeholderText: document.getElementById('placeholder-text'),
  answerFoot: document.getElementById('answer-foot'),
  post: document.getElementById('post-journal'),
  copy: document.getElementById('copy-response'),
  openTab: document.getElementById('open-tab-response'),
  sendTo: document.getElementById('send-to'),
  sendToMenu: document.getElementById('send-to-menu'),
  sendMenu: document.getElementById('send-menu'),
  sendRecipes: document.getElementById('send-recipes'),
  form: document.getElementById('ask-form'),
  instruction: document.getElementById('instruction'),
  clipboard: document.getElementById('clipboard'),
  send: document.getElementById('send'),
  review: document.getElementById('review'),
  reviewTarget: document.getElementById('review-target'),
  reviewSummary: document.getElementById('review-summary'),
  reviewText: document.getElementById('review-text'),
  status: document.getElementById('status'),
};

let currentPage = null;
let currentTab = null;
let catalog = null;
let catalogState = 'fallback';
let currentOrigin = null;
let shownURL = '';
let answerRaw = '';
let noteSource = '';
/**
 * The shown answer's lifecycle: phase, the ask, the page (url) and ticket it
 * was asked about, its action, and the note as it will be posted (split from
 * the answer, then whatever the analyst edited). Phases move only through
 * `moveTo`; see lib/answer.js for the allowed transitions.
 */
let answer = emptyAnswer();
let picking = false;
let handing = false;
/** The running ask: `{ id, tracker, stopped }`. */
let currentAsk = null;
let refreshSeq = 0;
let refreshTimer = null;
let consumeLock = null;
let pendingMismatchId = null;
let currentInstance = 'prod';
let selectedAgent = null;
/** A streaming answer follows the new text only while the reader is this close to the bottom. */
const STICK_PX = 40;
/** Streamed text waiting for the next frame: one render per frame, however fast it arrives. */
let streamFrame = 0;
let streamText = '';

/** Moves the answer to its next phase; an impossible move is refused and logged. */
function moveTo(phase, patch) {
  const next = moveAnswer(answer, phase, patch);
  if (!next) {
    console.warn(`[TerrierChat] answer cannot move ${answer.phase} -> ${phase}`);
    return false;
  }
  answer = next;
  return true;
}

/** Replaces the answer (restore or clear). Refused while an ask runs. */
function replaceAnswer(next) {
  if (!next || isAsking(answer)) return false;
  answer = next;
  return true;
}

function queueStream(text) {
  streamText = text;
  if (streamFrame) return;
  streamFrame = requestAnimationFrame(() => {
    streamFrame = 0;
    if (isAsking(answer)) showAnswer(streamText, { streaming: true });
  });
}

/** Renders streamed text still waiting on a frame (or drops it once the ask is over). */
function flushStream(render = true) {
  if (!streamFrame) return;
  cancelAnimationFrame(streamFrame);
  streamFrame = 0;
  if (render && isAsking(answer)) showAnswer(streamText, { streaming: true });
}

function say(message, tone = 'info') {
  el.status.textContent = message || '';
  el.status.dataset.tone = tone;
}

/** Every message to the worker says which window or tab this panel is for. */
async function ask(message) {
  const scope = await scopeReady;
  return chrome.runtime.sendMessage(scope ? { ...message, scope } : message);
}

function canRead() {
  return Boolean(currentPage?.body?.trim());
}

async function enabledExtras() {
  const captures = await loadCaptures();
  return captures.filter((capture) => capture.enabled && capture.body?.trim());
}

// --------------------------------------------------------------------- render

function renderCard(info) {
  const page = info?.page;
  const tab = info?.tab;
  const granted = Boolean(info?.ok || info?.granted);
  currentOrigin = null;
  try {
    if (tab?.url && /^https?:/i.test(tab.url)) currentOrigin = new URL(tab.url).origin;
  } catch {}

  if (info?.reason === 'unsupported-page') {
    currentPage = null;
    el.card.classList.remove('ticket');
    el.kicker.textContent = 'Page';
    el.title.textContent = 'This page isn’t supported';
    el.meta.textContent = 'Open a website or add text from your clipboard.';
    el.grant.hidden = true;
    return;
  }

  const title = page?.title || tab?.title || 'This page';
  const host = page?.host || tab?.host || '';
  el.title.textContent = title;
  el.card.classList.toggle('ticket', page?.kind === 'ticket');

  if (!info?.ok) {
    currentPage = null;
    el.kicker.textContent = host || 'Page';
    el.meta.textContent = granted ? 'Reload the page and try again.' : '';
    el.grant.hidden = granted || info?.reason !== 'no-access';
    if (!el.grant.hidden) {
      el.grantText.textContent = `Allow Companion to read ${host || 'this site'}. You can revoke access in Settings.`;
    }
    if (info?.reason && info.reason !== 'no-access') say(describe(info.reason), 'error');
    return;
  }

  currentPage = page;
  el.grant.hidden = true;
  if (page.kind === 'ticket') {
    el.kicker.textContent = page.ticket?.number || 'Ticket';
    const bits = [page.ticket?.state, page.ticket?.caller, page.ticket?.priority].filter(Boolean);
    bits.push(`${page.body.length.toLocaleString()} characters`);
    if (page.truncated) bits.push('Truncated');
    el.meta.textContent = bits.join(' · ');
  } else {
    el.kicker.textContent = host || 'Page';
    const bits = [];
    if (page.serviceNow) bits.push('Using visible text only. Open the classic form for ticket fields.');
    bits.push(`${page.body.length.toLocaleString()} characters`);
    if (page.truncated) bits.push('Truncated');
    el.meta.textContent = bits.join(' · ');
  }
}

function renderActions() {
  const actions = panelActions(currentPage, catalog);
  const note = catalogNote();
  el.catalogNote.hidden = !note;
  el.catalogNote.textContent = note;
  const ready = canRead() || Boolean(el.capsules.querySelector('[data-enabled="true"]'));
  el.actions.replaceChildren();
  let tint = 0;
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = action.primary
      ? 'pill pill-primary'
      : `pill glass tint-${ACTION_TINTS[tint++ % ACTION_TINTS.length]}`;
    button.textContent = action.label;
    button.disabled = isAsking(answer) || !ready;
    button.addEventListener('click', () => {
      showMenu(false);
      void runAsk(action.prompt, { followUp: false, label: action.label, actionId: action.id });
    });
    el.actions.append(button);
  }
  const asking = isAsking(answer) || answer.phase === 'posting';
  el.send.disabled = asking;
  el.pick.disabled = asking || handing;
  el.clipboard.disabled = asking;
  el.sendTo.disabled = handing;
  el.sendMenu.disabled = handing;
  el.sendRecipes.disabled = handing;
}

function catalogNote() {
  if (usesCatalog(currentPage, catalog)) return catalogState === 'cached' ? 'From CTS Recipes (cached)' : 'From CTS Recipes';
  if (currentPage?.kind !== 'ticket') return '';
  if (catalogState === 'bridge') return 'Using built-in actions. Open TerrierChat Menu on your Mac to connect CTS Recipes.';
  return 'Using built-in actions. Open CTS Recipes to load your ticket actions.';
}

function renderCapsules(captures) {
  el.capsules.replaceChildren();
  el.context.hidden = captures.length === 0;
  for (const capture of captures) {
    const meta = SOURCE[capture.source] ?? { label: capture.source, tint: 'azure' };
    const row = document.createElement('div');
    row.className = `capsule glass tint-${meta.tint === 'blue' ? 'azure' : meta.tint === 'emerald' ? 'jade' : meta.tint === 'cyan' ? 'surf' : meta.tint}`;
    row.dataset.enabled = String(capture.enabled);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.title = capture.enabled ? 'Included in your question. Click to exclude.' : 'Not included. Click to include in your question.';
    toggle.setAttribute('aria-pressed', String(capture.enabled));
    toggle.setAttribute('aria-label', `${meta.label}: include in the prompt`);
    const dot = document.createElement('span');
    dot.className = 'dot';
    toggle.append(dot);
    toggle.addEventListener('click', () => void setEnabled(capture.id, !capture.enabled));

    const label = document.createElement('span');
    label.className = 'capsule-label';
    const chars = `${capture.body.length.toLocaleString()} characters`;
    const name = capture.title && capture.title !== meta.label ? `${meta.label} · ${capture.title}` : meta.label;
    label.textContent = name;
    label.title = `${name} · ${chars}\n\n${capture.body.slice(0, 240)}`;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.append(icon('i-close'));
    remove.addEventListener('click', () => void removeCapture(capture.id));

    row.append(toggle, label, remove);
    el.capsules.append(row);
  }
}

function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

async function refreshCapsules() {
  renderCapsules(await loadCaptures());
  renderActions();
}

async function setEnabled(id, enabled) {
  const captures = await loadCaptures();
  const found = captures.find((capture) => capture.id === id);
  if (found) found.enabled = enabled;
  await saveCaptures(captures);
  renderCapsules(captures);
}

async function removeCapture(id) {
  const captures = (await loadCaptures()).filter((capture) => capture.id !== id);
  await saveCaptures(captures);
  renderCapsules(captures);
}

/**
 * Offers the CTS site card for this page. The chip is replaced as the page
 * changes, and it stays out of the prompt until the analyst turns it on.
 * A missing catalog is quiet: Ask CTS's books are optional on this Mac.
 */
async function syncSiteCard(page, seq) {
  const text = [page?.title, page?.body].filter(Boolean).join('\n').trim();
  let card = null;
  if (text) {
    try {
      const reply = await ask({ type: 'TG_SITE_CARD', payload: { text: text.slice(0, 20000) } });
      if (reply?.ok && reply.card?.body) card = reply.card;
    } catch {
      card = null;
    }
  }
  // A slow catalog lookup must not undo a capture edit or replace a newer page's card.
  const captures = await loadCaptures();
  if (seq !== refreshSeq) return;
  const rest = captures.filter((capture) => capture.id !== SITE_CARD_ID);
  if (!card) {
    if (rest.length !== captures.length) await saveCaptures(rest);
    return;
  }
  const previous = captures.find((capture) => capture.id === SITE_CARD_ID);
  await saveCaptures([
    {
      id: SITE_CARD_ID,
      source: 'site',
      title: card.title,
      detail: card.detail,
      url: null,
      body: card.body,
      enabled: previous?.body === card.body ? previous.enabled : false,
      partial: null,
      capturedAt: Date.now(),
    },
    ...rest,
  ]);
}

async function syncSelection(page) {
  const captures = await loadCaptures();
  const rest = captures.filter((capture) => capture.id !== SELECTION_ID);
  const text = page?.selection?.trim() || '';
  if (!text || rest.some((capture) => capture.source === 'selection' && capture.body === text)) {
    if (rest.length !== captures.length) await saveCaptures(rest);
    return;
  }
  const previous = captures.find((capture) => capture.id === SELECTION_ID);
  await saveCaptures([
    {
      id: SELECTION_ID,
      source: 'selection',
      title: 'Selection',
      detail: page.host,
      url: page.url,
      body: text,
      enabled: previous?.body === text ? previous.enabled : true,
      partial: null,
      capturedAt: Date.now(),
    },
    ...rest,
  ]);
}

async function forceSelection(text, url) {
  const body = String(text || '').trim();
  if (!body) return;
  const rest = (await loadCaptures()).filter((capture) => capture.id !== SELECTION_ID && capture.body !== body);
  await saveCaptures([
    {
      id: SELECTION_ID,
      source: 'selection',
      title: 'Selection',
      detail: currentPage?.host || '',
      url: url || currentPage?.url || '',
      body,
      enabled: true,
      partial: null,
      capturedAt: Date.now(),
    },
    ...rest,
  ]);
}

function showAnswer(raw, { streaming = false, note = null } = {}) {
  el.showHistory.hidden = isAsking(answer) || answer.phase === 'posting' || !pageHistory?.list(shownKey).length;
  const body = el.responseBody;
  // Measured before the re-render: a reader who scrolled up to read stays put.
  const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight <= STICK_PX;
  answerRaw = raw || '';
  el.responseBody.classList.toggle('streaming', streaming && Boolean(answerRaw));
  if (!answerRaw) {
    answer.note = '';
    noteSource = '';
    el.responseBody.replaceChildren(el.placeholder);
    el.placeholder.hidden = false;
    el.placeholder.classList.toggle('busy', isAsking(answer));
    el.placeholderText.textContent = isAsking(answer)
      ? 'Asking TerrierChat in a background tab…'
      : 'Choose an action above or type a question below.';
    el.answerFoot.hidden = true;
    el.dismiss.hidden = true;
    el.post.hidden = true;
    showSendTo(false);
    return;
  }
  el.placeholder.hidden = true;
  const spec = journalForAction(answer.actionId);
  if (spec && !streaming) {
    renderNote(spec, note);
  } else {
    // While it streams, the markers are noise. They are only a hand-off format.
    el.responseBody.innerHTML = renderMarkdown(answerRaw.split(NOTE_OPEN).join('').split(NOTE_CLOSE).join(''));
    answer.note = '';
    noteSource = '';
  }
  if (streaming && nearBottom) body.scrollTop = body.scrollHeight;
  el.answerFoot.hidden = streaming || isAsking(answer);
  el.dismiss.hidden = streaming || isAsking(answer) || answer.phase === 'posting';
  syncPostButton();
}

/**
 * A Reply or Work note shows two things: the note that will be posted, as
 * plain editable text, and anything TerrierChat said to the analyst, which is
 * never posted.
 */
function renderNote(spec, saved) {
  const split = splitNote(answerRaw);
  answer.note = typeof saved === 'string' ? saved : split.note;
  noteSource = split.source;
  const posted = answer.phase === 'posted';
  const locked = posted || answer.phase === 'posting';

  const card = document.createElement('section');
  card.className = 'note-card';
  const head = document.createElement('div');
  head.className = 'note-head';
  const kicker = document.createElement('span');
  kicker.className = 'kicker';
  kicker.textContent = spec.clientVisible ? 'Client email' : 'Internal work note';
  const hint = document.createElement('span');
  hint.className = 'note-hint';
  hint.textContent = posted ? 'Posted' : locked ? 'Posting…' : 'Click to edit before posting.';
  head.append(kicker, hint);

  const text = document.createElement('div');
  text.className = 'note-text';
  text.setAttribute('role', 'textbox');
  text.setAttribute('aria-readonly', String(locked));
  text.setAttribute('aria-multiline', 'true');
  text.setAttribute('aria-label', spec.clientVisible ? 'Reply to post' : 'Work note to post');
  text.contentEditable = locked ? 'false' : 'plaintext-only';
  text.spellcheck = true;
  text.textContent = answer.note;
  text.addEventListener('input', () => {
    if (answer.phase !== 'answered') return;
    answer.note = text.innerText;
    answer.armed = false;
    syncPostButton();
    void saveNoteEdit(hint);
  });
  card.append(head, text);

  if (noteSource === 'cleaned' && !posted) {
    const check = document.createElement('p');
    check.className = 'note-check';
    check.textContent = 'Companion removed what looked like comments meant for you. Review the draft before posting.';
    card.append(check);
  }

  const parts = [card];
  if (split.aside) {
    const aside = document.createElement('details');
    aside.className = 'note-aside';
    const summary = document.createElement('summary');
    summary.textContent = 'Comments for you only (not posted)';
    const body = document.createElement('div');
    body.className = 'note-aside-body';
    body.innerHTML = renderMarkdown(split.aside);
    aside.append(summary, body);
    parts.push(aside);
  }
  el.responseBody.replaceChildren(...parts);
}

async function saveNoteEdit(hint) {
  const { askId, note } = answer;
  try {
    await pageHistory.edit(askId, note);
    if (answer.askId === askId && answer.note === note) hint.textContent = 'Saved for this session';
  } catch {
    hint.textContent = 'Not saved. Copy your draft.';
  }
}

function syncPostButton() {
  const spec = journalForAction(answer.actionId);
  el.copy.title = spec ? 'Copy draft text' : 'Copy answer';
  el.copy.setAttribute('aria-label', el.copy.title);
  el.copy.disabled = Boolean(spec && !answer.note.trim());
  if (!spec || !answerRaw.trim() || isAsking(answer)) {
    el.post.hidden = true;
    return;
  }
  const posted = answer.phase === 'posted';
  el.post.hidden = false;
  el.post.disabled = answer.phase === 'posting' || posted || !answer.note.trim();
  el.post.textContent = posted
    ? (spec.clientVisible ? 'Reply posted' : 'Work note posted')
    : (answer.armed ? spec.confirm : spec.verb);
  el.post.title = spec.clientVisible
    ? 'ServiceNow emails the client after you confirm. Save any form changes first.'
    : 'Post an internal work note. Save any form changes first.';
}

function clearAnswer() {
  answerRaw = '';
  replaceAnswer(emptyAnswer());
  showAnswer('');
  el.answerLabel.textContent = 'Answer';
  el.responseAgent.hidden = true;
}

async function rememberAnswer(url, entry) {
  await pageHistory.save(url, entry);
}

function restoreAnswer(saved = pageHistory.current(shownKey)) {
  if (isAsking(answer)) return;
  if (!saved?.text) {
    clearAnswer();
    return;
  }
  replaceAnswer(restoredAnswer(answer, saved, shownURL));
  showAnswer(saved.text, { note: typeof saved.note === 'string' ? saved.note : null });
  el.answerLabel.textContent = saved.label || 'Answer';
  el.responseAgent.hidden = !saved.agent;
  el.responseAgent.textContent = saved.agent || '';
}

el.showHistory.addEventListener('click', () => {
  const key = shownKey;
  const number = currentPage?.ticket?.number;
  el.historyTitle.textContent = number ? `${number} history` : 'Page history';
  el.historyList.replaceChildren();
  answer.armed = false;
  syncPostButton();
  for (const item of pageHistory.list(key)) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row';
    row.setAttribute('aria-current', String(item.id === answer.askId));
    const heading = document.createElement('strong');
    heading.textContent = [item.label, item.agent, item.posted ? 'Posted' : journalForAction(item.actionId) ? 'Draft' : ''].filter(Boolean).join(' · ');
    const summary = document.createElement('span');
    const text = item.note ?? (journalForAction(item.actionId) ? splitNote(item.text).note : item.text);
    summary.textContent = text.trim().slice(0, 120) || 'Empty draft';
    const time = document.createElement('span');
    time.className = 'meta';
    time.textContent = new Date(item.at).toLocaleString();
    row.append(heading, summary, time);
    row.addEventListener('click', async () => {
      el.historyDialog.close();
      if (key !== shownKey || isAsking(answer)) return;
      restoreAnswer(item);
      say('');
      try {
        await pageHistory.select(key, item.id);
      } catch {
        say('Couldn’t save this history selection.', 'error');
      }
    });
    el.historyList.append(row);
  }
  el.historyDialog.showModal();
});

// -------------------------------------------------------------------- agents

function hueFor(id) {
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[hash % AVATAR_HUES.length];
}

function agentRow({ id, name, description, selected }) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'agent-row';
  row.setAttribute('aria-pressed', String(selected));
  row.dataset.id = id;

  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  if (id) {
    avatar.style.setProperty('--hue', hueFor(id));
    avatar.textContent = (name.trim()[0] || 'A').toUpperCase();
  } else {
    avatar.style.setProperty('--hue', '#cc0a21');
    avatar.append(icon('i-sparkles'));
  }

  const text = document.createElement('span');
  text.className = 'agent-text';
  const title = document.createElement('span');
  title.className = 'agent-title';
  title.textContent = name;
  text.append(title);
  if (description) {
    const desc = document.createElement('span');
    desc.className = 'agent-desc';
    desc.textContent = description;
    text.append(desc);
    row.title = `${name}\n${description}`;
  }

  const tick = icon('i-check');
  tick.classList.add('tick');
  row.append(avatar, text, tick);
  row.addEventListener('click', () => void chooseAgent(id || null));
  return row;
}

async function renderAgents(selectedId) {
  const origin = INSTANCES[currentInstance]?.origin;
  const agents = agentsFor(await loadAgents(), origin);
  const settings = await getSettings();
  const wanted = selectedId === undefined ? settings.agentId : selectedId;
  selectedAgent = agents.find((agent) => agent.id === wanted) ?? null;
  if (wanted && !selectedAgent) await setSettings({ agentId: null });

  el.agentCount.textContent = agents.length ? `${agents.length}` : '';
  const query = el.agentSearch.value;
  const shown = searchAgents(agents, query);
  const focusedStar = document.activeElement?.dataset.favorite;
  el.agentList.replaceChildren();
  if (!query.trim()) {
    el.agentList.append(agentRow({
      id: '',
      name: 'No agent',
      description: 'Use the current TerrierChat model.',
      selected: !selectedAgent,
    }));
  }
  for (const agent of shown) {
    const group = document.createElement('div');
    group.className = 'agent-choice';
    const favorite = isFavorite(agent, origin);
    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'round ghost favorite';
    star.dataset.favorite = agent.id;
    star.title = favorite ? `Remove ${agent.name} from favorites` : `Add ${agent.name} to favorites`;
    star.setAttribute('aria-label', star.title);
    star.setAttribute('aria-pressed', String(favorite));
    star.append(icon('i-star'));
    star.addEventListener('click', async () => {
      try {
        await setFavorite(agent.id, origin, !favorite);
        await renderAgents();
      } catch {
        say('Couldn’t save your favorites. Try again.', 'error');
      }
    });
    group.append(agentRow({
      id: agent.id,
      name: agent.name,
      description: agent.description,
      selected: agent.id === selectedAgent?.id,
    }), star);
    el.agentList.append(group);
    if (focusedStar === agent.id) star.focus();
  }
  if (!agents.length || !shown.length) {
    const empty = document.createElement('p');
    empty.className = 'agent-empty';
    empty.textContent = agents.length
      ? `No agent matches “${query.trim()}”.`
      : 'No agents yet. Sync them from TerrierChat, or add one from its link.';
    el.agentList.append(empty);
  }

  el.agentChipName.hidden = !selectedAgent;
  el.agentChipName.textContent = selectedAgent?.name ?? '';
  el.agentChip.title = selectedAgent ? `Agent: ${selectedAgent.name}` : 'Choose an agent';
  el.agentChip.setAttribute('aria-label', el.agentChip.title);
}

async function chooseAgent(id) {
  await setSettings({ agentId: id });
  await renderAgents(id);
  showMenu(false);
  say(selectedAgent ? `Selected ${selectedAgent.name}.` : 'Using the current TerrierChat model.', 'ok');
}

let checkSeq = 0;
async function refreshSession() {
  const seq = ++checkSeq;
  const instance = INSTANCES[currentInstance];
  el.chatLabel.textContent = `${instance.label} tab`;
  el.sessionDetail.textContent = '';
  el.recipesDetail.textContent = '';
  el.checkConnections.disabled = true;
  for (const badge of [el.sessionBadge, el.chatStatus, el.recipesStatus]) badge.dataset.state = 'unknown';
  for (const text of [el.sessionText, el.chatStatus, el.recipesStatus]) text.textContent = 'Checking…';
  const catalogCheck = refreshCatalog();
  const state = await ask({ type: 'TG_SESSION' }).catch(() => null);
  if (seq !== checkSeq) return;
  const connection = state?.connection;
  el.chatStatus.textContent = {
    connected: 'Connected', closed: 'Not open', loading: 'Loading', unresponsive: 'No response',
  }[connection] || 'Unavailable';
  el.chatStatus.dataset.state = connection === 'connected' ? 'in' : connection === 'closed' || connection === 'loading' ? 'unknown' : 'out';
  const signedIn = Boolean(state?.signedIn);
  const known = Boolean(state?.known);
  el.sessionBadge.dataset.state = signedIn ? 'in' : known ? 'out' : 'unknown';
  el.sessionText.textContent = signedIn ? 'Signed in' : known ? 'Signed out' : 'Not checked';
  el.sessionDetail.textContent = signedIn
    ? `You’re signed in to ${instance.label}.`
    : known
      ? `${instance.label} is signed out. Sign in, then ask again.`
      : connection === 'closed' ? `Open ${instance.label} in a tab, then check again.`
        : `Wait for ${instance.label} to load or reload its tab, then check again.`;
  await catalogCheck;
  if (seq !== checkSeq) return;
  el.checkConnections.disabled = false;
}
el.checkConnections.addEventListener('click', () => void refreshSession());

function showGear(open) {
  el.gearMenu.hidden = !open;
  el.settings.setAttribute('aria-expanded', String(open));
  if (open) {
    showMenu(false);
    void refreshSession();
  }
}

function showMenu(open) {
  if (open) showGear(false);
  el.menu.hidden = !open;
  el.agentChip.setAttribute('aria-expanded', String(open));
  if (!open) {
    el.agentForm.hidden = true;
    el.agentAdd.setAttribute('aria-expanded', 'false');
    if (el.agentSearch.value) {
      el.agentSearch.value = '';
      void renderAgents();
    }
  } else {
    requestAnimationFrame(() => el.agentSearch.focus());
  }
}

function applyInstance(id) {
  const instance = INSTANCES[id] ? id : 'prod';
  currentInstance = instance;
  el.prod.setAttribute('aria-checked', String(instance === 'prod'));
  el.test.setAttribute('aria-checked', String(instance === 'test'));
  el.testPill.hidden = instance !== 'test';
  el.prod.title = INSTANCES.prod.origin;
  el.test.title = INSTANCES.test.origin;
  // Roving tabindex (WAI-ARIA radio group): Tab reaches the checked radio, arrows move within.
  el.prod.tabIndex = instance === 'prod' ? 0 : -1;
  el.test.tabIndex = instance === 'test' ? 0 : -1;
}

/** Arrow keys move focus to the next or previous instance radio and check it, wrapping. */
function onInstanceKey(event) {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const radios = [el.prod, el.test];
  const next = radios[(radios.indexOf(event.currentTarget) + step + radios.length) % radios.length];
  next.focus();
  if (next.getAttribute('aria-checked') !== 'true') next.click();
}

// ----------------------------------------------------------------- active tab

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refreshPage(), 120);
}

async function refreshPage() {
  const seq = ++refreshSeq;
  await historyReady;
  let info = null;
  try {
    info = await ask({ type: 'TG_READ_ACTIVE_TAB' });
  } catch (error) {
    // A worker that is restarting rejects; render "no access" rather than stall init.
    info = { ok: false, reason: 'no-content', detail: String(error) };
  }
  if (seq !== refreshSeq) return;

  const nextURL = info?.page?.url || info?.tab?.url || '';
  const nextKey = pageKey(nextURL, info?.page?.ticket?.number);
  const changed = shownKey !== nextKey;
  if (changed || shownURL !== nextURL || currentTab?.id !== info?.tab?.id) {
    if (el.review.open) el.review.close('changed');
    if (el.historyDialog.open) el.historyDialog.close();
  }
  currentTab = info?.tab;
  shownURL = nextURL;
  shownKey = nextKey;
  if (changed) {
    el.instruction.value = pageHistory.question(shownKey);
    if (!isAsking(answer)) {
      say('');
      restoreAnswer();
    }
  }

  renderCard(info);
  if (info?.ok) await syncSelection(info.page);
  else await syncSelection(null);
  await syncSiteCard(info?.ok ? info.page : null, seq);
  if (seq !== refreshSeq) return;
  await refreshCapsules();
  return seq === refreshSeq ? info : null;
}

// ----------------------------------------------------------------------- ask

async function buildCaptures(followUp, settings) {
  const list = [];
  if (currentPage?.body?.trim()) {
    list.push(makeCapture({
      source: 'page',
      title: currentPage.ticket?.number || currentPage.title,
      detail: currentPage.host,
      url: currentPage.url,
      body: currentPage.body,
      partial: currentPage.truncated
        ? `Truncated at ${Number(settings.maxPageChars).toLocaleString()} characters`
        : null,
    }));
  }
  list.push(...(await enabledExtras()));
  const previous = journalForAction(answer.actionId) ? answer.note : answerRaw;
  if (followUp && previous.trim()) {
    list.push(makeCapture({
      source: 'answer',
      title: 'Previous answer',
      body: previous.slice(0, 20000),
      partial: previous.length > 20000 ? 'Truncated' : null,
    }));
  }
  return list;
}

/** Show the exact same compose() output as the worker, never interpreted as HTML. */
function reviewQuestion(instruction, captures, destination, agentLabel) {
  const prompt = compose(instruction, captures);
  const instance = INSTANCES[destination.instance];
  const fresh = destination.newChatPerSend || destination.agentId;
  el.reviewTarget.textContent = `${instance.short} · ${agentLabel || 'Default model'} · ${fresh ? 'New chat' : 'May reuse the last chat'}`;
  const sources = captures.map((item) => SOURCE[item.source]?.label || item.source);
  el.reviewSummary.textContent = [
    sources.join(', ') || 'Question only',
    `${prompt.length.toLocaleString()} characters`,
    captures.some((item) => item.partial) ? 'Some text was truncated.' : '',
  ].filter(Boolean).join(' · ');
  el.reviewText.textContent = prompt;
  el.review.returnValue = 'cancel';
  el.review.showModal();
  el.reviewText.scrollTop = 0;
  return new Promise((resolve) => {
    el.review.addEventListener('close', () => {
      el.reviewText.textContent = '';
      resolve(el.review.returnValue);
    }, { once: true });
  });
}

async function runAsk(instruction, { followUp = false, label = 'Answer', actionId = '' } = {}) {
  if (isAsking(answer) || el.review.open || answer.phase === 'posting') return false;
  const page = currentPage;
  const tab = currentTab;
  const askedKey = shownKey;
  const askedURL = page?.url || shownURL;
  const text = String(instruction || '').trim();
  const settings = await getSettings();
  const captures = await buildCaptures(followUp, settings);
  if (isAsking(answer) || el.review.open) return false;
  if (picking) await stopPick(false);
  if (page !== currentPage || askedURL !== shownURL) {
    say('The page changed. Review the context and ask again.', 'error');
    return false;
  }
  if (!text && !captures.length) {
    say('Allow access to the site or add text first.', 'error');
    return false;
  }

  const keepAction = followUp ? (actionId || answer.actionId) : actionId;
  // A Reply or Work note is posted to the ticket, so ask for it in a form
  // where the note can be told apart from TerrierChat's comments to the analyst.
  const postSpec = journalForAction(keepAction);
  const asked = postSpec ? `${text}\n${postingInstruction(postSpec)}` : text;
  const keepTicket = followUp ? (answer.ticket || currentPage?.ticket?.number || '') : (currentPage?.ticket?.number || '');
  const agentLabel = selectedAgent?.name ?? '';
  const destination = { instance: currentInstance, agentId: selectedAgent?.id ?? null, newChatPerSend: settings.newChatPerSend };
  answer.armed = false;
  syncPostButton();
  const decision = await reviewQuestion(asked, captures, destination, agentLabel);
  if (decision !== 'send') {
    say(decision === 'changed' ? 'Page changed. Nothing was sent.' : 'Question not sent.');
    setTimeout(() => void consumePending(), 50);
    return false;
  }
  const active = await ask({ type: 'TG_ACTIVE_TAB_INFO' }).catch(() => null);
  if (!active?.ok || tab?.id !== active.id || tab?.url !== active.url || shownURL !== askedURL) {
    say('The page changed. Review the context and ask again.', 'error');
    return false;
  }
  const askId = newAskId();
  // The action and ticket are set once an answer lands; until then nothing is postable.
  if (!moveTo('asking', { askId, url: askedURL, ticket: '', actionId: '', note: '' })) return false;
  renderActions();
  el.answerLabel.textContent = label || 'Answer';
  el.responseAgent.hidden = !agentLabel;
  el.responseAgent.textContent = agentLabel;
  el.spinner.hidden = false;
  el.stop.hidden = false;
  showAnswer('');
  say('Asking TerrierChat…');

  const tracker = askTracker();
  const thisAsk = { id: askId, tracker, stopped: false };
  currentAsk = thisAsk;
  let answered = false;
  let saved = false;

  try {
    // The direct reply is one of several ways the answer can come back. If the
    // worker was unloaded mid-answer, the reply never comes or the channel
    // closes; the stored result or a direct collect from the tab still lands.
    ask({ type: 'TG_ASK', payload: { instruction: asked, captures, askId, destination } })
      .then((reply) => tracker.reply(reply), () => {});
    let result = await tracker.promise;
    flushStream();
    if (!thisAsk.stopped && (result?.reason === 'answer-lost' || result?.reason === 'generation-timeout')) {
      const collected = await ask({ type: 'TG_ASK_COLLECT', payload: { id: askId } }).catch(() => null);
      if (collected?.done && isUsableReply(collected.result)) result = collected.result;
    }
    if (thisAsk.stopped) {
      say('Stopped.');
      return false;
    }
    if (!result?.ok) {
      const message = describe(result?.reason);
      if (answerRaw && result?.reason === 'answer-lost') {
        say('The answer stopped arriving. The text above is what came through; open the TerrierChat tab for the rest.', 'error');
        return false;
      }
      say(message, 'error');
      if (result?.reason === 'signed-out') showGear(true);
      return false;
    }
    if (result.text) {
      // Still asking until `finally`: the post button waits for the answer to settle.
      answered = true;
      Object.assign(answer, { actionId: keepAction || '', ticket: keepTicket });
      answerRaw = result.text;
      try {
        await rememberAnswer(askedURL, {
          id: askId,
          text: result.text,
          label: label || 'Answer',
          agent: agentLabel,
          actionId: answer.actionId,
          ticketNumber: answer.ticket,
        });
        saved = Boolean(askedURL);
        say('Answer received.', 'ok');
      } catch {
        say('Couldn’t save this answer. Open the TerrierChat tab to keep a copy.', 'error');
      }
    } else {
      showAnswer(answerRaw || '');
      say('TerrierChat returned no text.', 'error');
    }
    return Boolean(result.text);
  } catch (error) {
    if (answerRaw) say('The connection dropped. The text above is what arrived.', 'error');
    else {
      say(String(error), 'error');
    }
    return false;
  } finally {
    flushStream(false);
    if (currentAsk?.id === askId) currentAsk = null;
    if (answer.askId === askId && isAsking(answer)) moveTo(answered ? 'answered' : 'error');
    el.spinner.hidden = true;
    el.stop.hidden = true;
    if (askedKey !== shownKey) {
      clearAnswer();
      restoreAnswer();
      if (saved) say('Answer saved. Return to the original page to read it.', 'ok');
    } else {
      showAnswer(answerRaw);
    }
    renderActions();
    // An ask queued while this one ran waited its turn. Pick it up now.
    setTimeout(() => void consumePending(), 50);
  }
}

async function consumePending() {
  if (consumeLock) return consumeLock;
  consumeLock = (async () => {
    await catalogReady;
    const { pendingAsk } = await chrome.storage.session.get('pendingAsk');
    if (!pendingAsk?.id) return;
    if (Number.isFinite(pendingAsk.at) && Date.now() - pendingAsk.at > PENDING_ASK_MAX_MS) {
      await chrome.storage.session.remove('pendingAsk');
      return;
    }
    // Only the panel for the tab the ask came from takes it: that window's side
    // panel in Chrome, that tab's dock in Safari. Every other panel leaves it.
    await scopeReady;
    const target = { tabId: pendingAsk.tabId ?? undefined, windowId: pendingAsk.windowId ?? undefined };
    if ((pendingAsk.tabId != null || pendingAsk.windowId != null) && !isMine(DOCKED ? { tabId: target.tabId } : target)) return;
    if (isAsking(answer) || el.review.open || answer.phase === 'posting') return;
    clearTimeout(refreshTimer);
    const info = await refreshPage();
    const latest = (await chrome.storage.session.get('pendingAsk')).pendingAsk;
    if (latest?.id !== pendingAsk.id) return;
    if (!info || (pendingAsk.tabId != null && pendingAsk.tabId !== info.tab?.id)
        || (pendingAsk.tabURL && pendingAsk.tabURL !== info.tab?.url)
        || (pendingAsk.url && pendingAsk.url !== info.page?.url)) {
      // Keep the queued question until the original page is back, or it goes stale.
      if (pendingMismatchId !== pendingAsk.id) {
        pendingMismatchId = pendingAsk.id;
        say('The active page changed. Return to the original page and ask again.', 'error');
      }
      return;
    }
    const seq = refreshSeq;
    if (pendingAsk.selection) await forceSelection(pendingAsk.selection, pendingAsk.url);
    await refreshCapsules();
    if (seq !== refreshSeq) {
      say('The page changed. Review the context and ask again.', 'error');
      return;
    }
    await chrome.storage.session.remove('pendingAsk');
    pendingMismatchId = null;
    const chosen = panelActions(currentPage, catalog).find((item) => item.primary) ?? primaryAction(currentPage, catalog);
    const instruction = String(pendingAsk.instruction || '').trim();
    const label = pendingAsk.label || chosen.label;
    await runAsk(instruction || chosen.prompt, { label, actionId: instruction ? '' : chosen.id });
  })().finally(() => {
    consumeLock = null;
  });
  return consumeLock;
}

// -------------------------------------------------------------------- events

el.settings.addEventListener('click', () => showGear(el.gearMenu.hidden));
document.getElementById('customize-actions').addEventListener('click', () => {
  showGear(false);
  el.settings.focus();
  customizeActions(currentPage, catalog);
});
if (DOCKED) {
  document.body.classList.add('docked');
  const close = document.getElementById('dock-close');
  close.hidden = false;
  close.addEventListener('click', () => parent.postMessage({ tg: 'dock-close' }, '*'));
}
el.openSettings.addEventListener('click', () => {
  showGear(false);
  chrome.runtime.openOptionsPage();
});
el.signIn.addEventListener('click', async () => {
  showGear(false);
  const result = await ask({ type: 'TG_SIGN_IN' }).catch(() => null);
  say(result?.ok
    ? `BU Login opened in a new tab. Come back here once ${INSTANCES[currentInstance].label} loads.`
    : describe(result?.reason), result?.ok ? 'ok' : 'error');
});
el.agentChip.addEventListener('click', () => showMenu(el.menu.hidden));

el.prod.addEventListener('click', async () => {
  if (currentInstance === 'prod') return;
  await setSettings({ instance: 'prod', agentId: null });
  applyInstance('prod');
  await renderAgents();
  say('Using TerrierChat.');
});
el.prod.addEventListener('keydown', onInstanceKey);
el.test.addEventListener('keydown', onInstanceKey);
el.test.addEventListener('click', async () => {
  if (currentInstance === 'test') return;
  await setSettings({ instance: 'test', agentId: null });
  applyInstance('test');
  await renderAgents();
  say('Using TerrierChat Test.');
});

el.agentSearch.addEventListener('input', () => void renderAgents());
el.agentSearch.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const first = el.agentList.querySelector('.agent-row');
  if (first) first.click();
});

el.agentSync.addEventListener('click', async () => {
  say('Syncing agents…');
  el.agentSync.disabled = true;
  try {
    const result = await ask({ type: 'TG_SYNC_AGENTS' });
    if (result?.ok) {
      await renderAgents();
      if (result.source === 'api') {
        say(result.discoveredCount
          ? `Found ${result.discoveredCount} agent${result.discoveredCount === 1 ? '' : 's'} in your TerrierChat account.`
          : 'Your TerrierChat account has no agents yet.', 'ok');
      } else {
        say(result.discoveredCount
          ? `The account list was unavailable. Found ${result.discoveredCount} agent${result.discoveredCount === 1 ? '' : 's'} on the open page.`
          : describe('agents-api'), result.discoveredCount ? 'ok' : 'error');
      }
    } else {
      say(describe(result?.reason), 'error');
      if (result?.reason === 'signed-out') showGear(true);
    }
  } catch (error) {
    say(String(error), 'error');
  } finally {
    el.agentSync.disabled = false;
  }
});

el.agentAdd.addEventListener('click', () => {
  el.agentForm.hidden = !el.agentForm.hidden;
  el.agentAdd.setAttribute('aria-expanded', String(!el.agentForm.hidden));
  if (!el.agentForm.hidden) el.agentLink.focus();
});
el.agentCancel.addEventListener('click', () => {
  el.agentForm.hidden = true;
  el.agentAdd.setAttribute('aria-expanded', 'false');
  el.agentAdd.focus();
});
el.agentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const instance = INSTANCES[currentInstance];
  const id = parseAgentId(el.agentLink.value, instance.origin);
  if (!id) {
    say(`Paste an agent link from ${instance.label} (${instance.short}) or switch environments.`, 'error');
    return;
  }
  await addAgent({ id, name: el.agentName.value, origin: instance.origin });
  el.agentLink.value = '';
  el.agentName.value = '';
  await chooseAgent(id);
  say('Agent saved.', 'ok');
});

el.grantBtn.addEventListener('click', async () => {
  if (!currentOrigin) return;
  try {
    const granted = await chrome.permissions.request({ origins: [`${currentOrigin}/*`] });
    if (!granted) {
      say('Access declined.', 'error');
      return;
    }
    await refreshPage();
  } catch (error) {
    say(String(error), 'error');
  }
});

el.clear.addEventListener('click', async () => {
  await saveCaptures([]);
  await refreshCapsules();
});

el.clipboard.addEventListener('click', async () => {
  try {
    const text = (await navigator.clipboard.readText())?.trim();
    if (!text) {
      say(describe('clipboard-empty'), 'error');
      return;
    }
    const firstLine = text.split('\n')[0].trim();
    const title = firstLine.length > 40 ? `${firstLine.slice(0, 38)}…` : firstLine || 'Clipboard';
    await addCapture(makeCapture({
      source: 'clipboard',
      title,
      detail: 'Clipboard',
      body: text,
    }));
    await refreshCapsules();
    say('Clipboard added.', 'ok');
  } catch {
    say(describe('clipboard-error'), 'error');
  }
});

async function saveQuestionDraft(key, value) {
  try {
    await pageHistory.saveQuestion(key, value);
  } catch {
    say('Couldn’t save your question. Copy it before leaving the panel.', 'error');
  }
}

el.instruction.addEventListener('input', () => {
  if (shownKey) void saveQuestionDraft(shownKey, el.instruction.value);
});

el.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const submitted = el.instruction.value;
  const instruction = submitted.trim();
  if (!instruction) {
    say('Write a question, or use one of the actions above.', 'error');
    return;
  }
  const followUp = Boolean(answerRaw) && ['answered', 'posted'].includes(answer.phase);
  const key = shownKey;
  void runAsk(instruction, { followUp, label: 'Answer' }).then((ok) => {
    if (!ok) return;
    if (pageHistory.question(key) === submitted) void saveQuestionDraft(key, '');
    if (shownKey === key && el.instruction.value === submitted) el.instruction.value = '';
  });
});

el.post.addEventListener('click', () => void postCurrentAnswer());

async function postCurrentAnswer() {
  const spec = journalForAction(answer.actionId);
  if (!spec || answer.phase !== 'answered') return;
  // The answer names the page and ticket it was asked about, whatever the panel shows when the post lands.
  const postURL = answer.url || shownURL || currentPage?.url || '';
  const liveNumber = currentPage?.ticket?.number || '';
  const expectNumber = answer.ticket || liveNumber;
  if (answer.ticket && liveNumber && answer.ticket !== liveNumber) {
    answer.armed = false;
    syncPostButton();
    say(`This draft is for ${answer.ticket}. This tab is ${liveNumber}.`, 'error');
    return;
  }
  const prepared = postRequest({ field: spec.field, text: answer.note, expectNumber });
  if (!prepared.ok) {
    say(describe(prepared.reason), 'error');
    return;
  }
  if (spec.clientVisible && !answer.armed) {
    answer.armed = true;
    answer.armedAt = Date.now();
    syncPostButton();
    const who = currentPage?.ticket?.caller || 'the client';
    say(`Email ${who} on ${prepared.expectNumber}? Select “Email the client” to send or press Esc to cancel.`, 'error');
    return;
  }
  if (spec.clientVisible && Date.now() - answer.armedAt < 600) return;
  if (!moveTo('posting')) return;
  // The answer being posted. If the panel moves on (another page, a new ask), the result is not applied to that one.
  const mine = answer;
  const shown = { id: mine.askId, text: answerRaw, label: el.answerLabel.textContent, agent: el.responseAgent.hidden ? '' : el.responseAgent.textContent };
  showAnswer(answerRaw, { note: prepared.text });
  say(spec.clientVisible
    ? `Emailing ${currentPage?.ticket?.caller || 'the client'} on ${prepared.expectNumber}…`
    : `Posting the work note on ${prepared.expectNumber}…`);
  let result;
  try {
    result = await ask({
      type: 'TG_POST_JOURNAL',
      payload: { field: prepared.field, text: prepared.text, expectNumber: prepared.expectNumber },
    });
  } catch {
    if (answer !== mine) return;
    moveTo('answered');
    showAnswer(answerRaw, { note: prepared.text });
    say(describe('post-failed'), 'error');
    return;
  }
  if (!result?.ok) {
    if (answer !== mine) return;
    moveTo('answered');
    showAnswer(answerRaw, { note: prepared.text });
    if (result?.reason === 'wrong-ticket') {
      say(`This draft is for ${prepared.expectNumber}. The form is ${result.number || 'a different ticket'}.`, 'error');
      return;
    }
    say(describe(result?.reason), 'error');
    return;
  }
  if (answer === mine && moveTo('posted')) {
    showAnswer(answerRaw, { note: prepared.text });
    const where = spec.clientVisible ? 'Reply posted. ServiceNow emails the client.' : 'Work note posted.';
    const check = result.reload === false
      ? ' Save your changes before refreshing the ticket.'
      : result.confirmed === false ? ' Check the activity stream after refreshing.' : '';
    say(`${where}${check}`, 'ok');
  }
  try {
    await rememberAnswer(postURL, {
      ...shown,
      actionId: mine.actionId,
      ticketNumber: mine.ticket || result.number || prepared.expectNumber,
      note: prepared.text,
      posted: true,
    });
    if (answer.askId === mine.askId && answer.phase !== 'posted') restoreAnswer();
  } catch {
    say('Posted, but history wasn’t saved. Check the ticket before posting again.', 'error');
  }
}

el.copy.addEventListener('click', async () => {
  answer.armed = false;
  syncPostButton();
  if (!answerRaw) return;
  const isNote = Boolean(journalForAction(answer.actionId));
  if (isNote && !answer.note.trim()) return;
  try {
    await navigator.clipboard.writeText(isNote ? answer.note : answerRaw);
  } catch {
    say('Could not write to the clipboard.', 'error');
    return;
  }
  el.copy.querySelector('use')?.setAttribute('href', '#i-check');
  say(isNote ? 'Draft text copied.' : 'Answer copied.', 'ok');
  setTimeout(() => el.copy.querySelector('use')?.setAttribute('href', '#i-copy'), 1600);
});

el.openTab.addEventListener('click', () => void ask({ type: 'TG_FOCUS_TAB' }).catch(() => {}));

el.pick.addEventListener('click', () => void togglePick());

el.sendMenu.addEventListener('click', () => {
  showSendTo(false, { returnFocus: true });
  void sendHandoff(false);
});

el.sendRecipes.addEventListener('click', () => {
  showSendTo(false, { returnFocus: true });
  void sendHandoff(true);
});

// Send to…: a WAI-ARIA menu button. Enter, Space, or a click opens it on the first item.
el.sendTo.addEventListener('click', () => showSendTo(el.sendToMenu.hidden));
el.sendTo.addEventListener('keydown', onSendToKey);
el.sendToMenu.addEventListener('keydown', onSendMenuKey);

function sendItems() {
  return [el.sendMenu, el.sendRecipes].filter((item) => !item.disabled);
}

/** Opens (focusing an item: 0 first, -1 last) or closes the Send to… menu. */
function showSendTo(open, { focus = 0, returnFocus = false } = {}) {
  el.sendToMenu.hidden = !open;
  el.sendTo.setAttribute('aria-expanded', String(open));
  if (open) sendItems().at(focus)?.focus();
  else if (returnFocus) el.sendTo.focus();
}

function onSendToKey(event) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  showSendTo(true, { focus: event.key === 'ArrowDown' ? 0 : -1 });
}

function onSendMenuKey(event) {
  const items = sendItems();
  const at = items.indexOf(event.target);
  if (event.key === 'Escape') {
    event.preventDefault();
    // The panel's own Escape (disarm a post, cancel a pick) waits for the next press.
    event.stopPropagation();
    showSendTo(false, { returnFocus: true });
  } else if (event.key === 'Tab') {
    showSendTo(false);
  } else {
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined || !items.length) return;
    event.preventDefault();
    items[(next + items.length) % items.length].focus();
  }
}

el.dismiss.addEventListener('click', async () => {
  const id = answer.askId;
  clearAnswer();
  if (!id) return;
  try {
    await pageHistory.remove(id);
    showAnswer(answerRaw);
  } catch {
    say('Couldn’t clear the saved answer.', 'error');
  }
});

el.stop.addEventListener('click', async () => {
  if (!currentAsk) return;
  currentAsk.stopped = true;
  // Free the panel now, even if the worker never answers the stop.
  currentAsk.tracker.stop();
  await ask({ type: 'TG_STOP_GENERATION', payload: { askId: currentAsk.id } }).catch(() => {});
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (picking) {
    void stopPick(true);
    return;
  }
  if (answer.armed) {
    answer.armed = false;
    syncPostButton();
    say('Left the reply in the panel.');
    return;
  }
  if (!el.menu.hidden) showMenu(false);
  if (!el.gearMenu.hidden) showGear(false);
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // The picker runs in one tab. Only that tab's panel hears what was picked.
  if (/^TG_PICK/.test(message?.type || '') && !isMine({ tabId: sender?.tab?.id, windowId: sender?.tab?.windowId })) return;
  if (message?.type === 'TG_PICKED') void addPicked(message.payload);
  else if (message?.type === 'TG_PICK_CANCELLED') {
    if (picking) say('Pick cancelled.');
    setPicking(false);
  } else if (message?.type === 'TG_PICK_EMPTY') {
    say('That element has no text.');
  }
});

function setPicking(on) {
  picking = on;
  el.pick.title = on ? 'Cancel selection (Esc)' : 'Select text from a page element';
  el.pick.setAttribute('aria-label', el.pick.title);
  el.pick.setAttribute('aria-pressed', String(on));
  el.pickHint.hidden = !on;
}

async function stopPick(announce) {
  setPicking(false);
  await ask({ type: 'TG_PICK_STOP' }).catch(() => {});
  if (announce) say('Pick cancelled.');
}

async function togglePick() {
  if (picking) {
    await stopPick(true);
    return;
  }
  const result = await ask({ type: 'TG_PICK' }).catch(() => null);
  if (!result?.ok) {
    say(describe(result?.reason || 'no-access'), 'error');
    return;
  }
  setPicking(true);
  say('');
}

async function addPicked(payload) {
  setPicking(false);
  void ask({ type: 'TG_PICK_STOP' }).catch(() => {});
  const text = String(payload?.text || '').trim();
  if (!text) {
    say('That element has no text.');
    return;
  }
  const label = String(payload?.label || 'Selection').trim() || 'Selection';
  await addCapture(makeCapture({
    source: 'selection',
    title: label,
    detail: 'Picked',
    url: payload?.url || currentPage?.url || null,
    body: text,
    partial: payload?.truncated ? 'Truncated' : null,
  }));
  await refreshCapsules();
  say(`Added ${label}.`, 'ok');
}

async function sendHandoff(wake) {
  const text = String(answerRaw || '').trim();
  if (!text) {
    say('There is no answer to send yet.', 'error');
    return;
  }
  handing = true;
  renderActions();
  say(wake ? 'Sending to CTS Recipes…' : 'Saving to TerrierChat Menu…');
  let result = null;
  try {
    result = await ask({
      type: 'TG_HANDOFF',
      payload: {
        wake,
        text,
        // The ticket and page the answer was asked about, not whatever tab is showing now.
        title: answer.ticket || (currentPage?.url === answer.url ? currentPage?.ticket?.number || currentPage?.title : '') || '',
        url: answer.url || currentPage?.url || '',
      },
    });
  } catch {
    result = { ok: false, reason: 'bridge-failed' };
  } finally {
    // A thrown send used to leave both hand-off buttons disabled for good.
    handing = false;
    renderActions();
  }
  if (!result?.ok) {
    say(describe(result?.reason || 'bridge-failed'), 'error');
    return;
  }
  const shortened = result.truncated ? ' The text was shortened to fit the handoff.' : '';
  say(wake ? `Sent to the CTS Recipes inbox.${shortened}` : `Saved to TerrierChat Menu.${shortened}`, 'ok');
}

chrome.storage.session.onChanged.addListener((changes) => {
  if (changes[myCapturesKey]) void refreshCapsules();
  const reread = changes.reread?.newValue;
  // A plain timestamp is an older worker's "every panel"; an object names the tab.
  if (reread && (typeof reread !== 'object' || isMine({ tabId: reread.tabId, windowId: reread.windowId }))) scheduleRefresh();
  if (changes.pendingAsk?.newValue) void consumePending();
  const live = changes.liveAnswer?.newValue;
  // Streamed text belongs to one ask. Another window's answer is never shown here.
  if (isAsking(answer) && currentAsk && !currentAsk.tracker.done && live?.text && forAsk(live, currentAsk.id)) {
    if (answer.phase === 'asking') moveTo('streaming');
    currentAsk.tracker.text(live.text);
    queueStream(live.text);
  }
  const alive = changes.askAlive?.newValue;
  if (currentAsk && forAsk(alive, currentAsk.id)) {
    currentAsk.tracker.alive(alive.stage);
    // Another window's question is in the TerrierChat tab; this one takes its turn next.
    if (alive.stage === 'queued' && !answerRaw) say('Waiting for another window\'s question to finish…');
    else if (alive.stage !== 'queued' && el.status.textContent.startsWith('Waiting for another window')) say('Asking TerrierChat…');
  }
  if (currentAsk && forAsk(changes.askResult?.newValue, currentAsk.id)) currentAsk.tracker.settle(changes.askResult.newValue.result);
});

chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.agents) void renderAgents();
});

chrome.storage.sync.onChanged.addListener((changes) => {
  if (changes.instance?.newValue) {
    applyInstance(changes.instance.newValue);
    if (!el.gearMenu.hidden) void refreshSession();
    void renderAgents();
  }
  if (changes.agentId && !changes.instance) void renderAgents();
});

// Clicking anywhere outside the agent sheet closes it.
document.addEventListener('pointerdown', (event) => {
  if (!el.menu.hidden && !el.menu.contains(event.target) && !el.agentChip.contains(event.target)) showMenu(false);
  if (!el.gearMenu.hidden && !el.gearMenu.contains(event.target) && !el.settings.contains(event.target)) showGear(false);
  if (!el.sendToMenu.hidden && !el.sendToMenu.contains(event.target) && !el.sendTo.contains(event.target)) showSendTo(false);
});

// Tab events from other windows (Chrome) or other tabs (Safari dock) are not this panel's.
chrome.tabs.onActivated.addListener((info) => {
  if (isMine({ tabId: info.tabId, windowId: info.windowId })) {
    scheduleRefresh();
    void consumePending();
  }
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!isMine({ tabId, windowId: tab.windowId })) return;
  const showing = tab.active || DOCKED;
  if (showing && changeInfo.url && picking) void stopPick(false);
  if (showing && (changeInfo.status === 'complete' || changeInfo.url)) {
    scheduleRefresh();
    void consumePending();
  }
});
chrome.permissions.onAdded.addListener(() => scheduleRefresh());
chrome.permissions.onRemoved.addListener(() => scheduleRefresh());

let catalogSeq = 0;
async function refreshCatalog() {
  const seq = ++catalogSeq;
  try {
    const result = await ask({ type: 'TG_CATALOG' });
    if (seq !== catalogSeq) return;
    if (result?.ok && Array.isArray(result.catalog?.actions) && result.catalog.actions.length) {
      catalog = result.catalog;
      catalogState = result.cached ? 'cached' : 'live';
    } else {
      catalog = null;
      catalogState = result?.reason === 'bridge-missing' || result?.reason === 'bridge-failed' ? 'bridge' : 'fallback';
    }
  } catch {
    if (seq !== catalogSeq) return;
    catalog = null;
    catalogState = 'fallback';
  }
  el.recipesStatus.textContent = { live: 'Catalog available', cached: 'Cached', bridge: 'Not connected', fallback: 'No actions' }[catalogState];
  el.recipesStatus.dataset.state = catalogState === 'live' ? 'in' : 'unknown';
  el.recipesDetail.textContent = {
    live: '',
    cached: 'Using saved actions. Open TerrierChat Menu on your Mac to refresh them.',
    bridge: 'CTS Recipes is optional. Open TerrierChat Menu on your Mac to connect it.',
    fallback: 'Open CTS Recipes on your Mac to load ticket actions.',
  }[catalogState];
  renderActions();
}

const catalogReady = Promise.all([refreshCatalog(), loadLayouts(renderActions)]);

async function init() {
  await scopeReady;
  const settings = await getSettings();
  applyInstance(settings.instance);
  await renderAgents(settings.agentId);
  await catalogReady;
  await refreshPage();
  await consumePending();
}

void init();
