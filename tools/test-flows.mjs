#!/usr/bin/env node
/**
 * Comprehensive tests for end-to-end companion flows:
 * - Clipboard context extraction and prompt composition
 * - Response state handling and formatting
 * - Agent resolution and URL synthesis
 * - Failure code mapping
 *
 *     node tools/test-flows.mjs
 */

import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { postJournalInPage } from '../lib/journal.js';
import { openHistory, pageKey } from '../lib/history.js';
import { visibleActions, TICKET_ACTIONS } from '../lib/actions.js';

globalThis.crypto ??= webcrypto;

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const load = (rel) => import(pathToFileURL(join(ROOT, rel)).href);

const { makeCapture, compose, totalChars, SOURCE } = await load('lib/prompt.js');
const { parseAgentId, chatURL, promptURL, mergeDiscoveredAgents } = await load('lib/agents.js');
const { describe } = await load('lib/messages.js');
const { journalForAction, postRequest, choosePostResult, splitNote, toPlainText, postingInstruction, NOTE_OPEN, NOTE_CLOSE } = await load('lib/journal.js');
const { INSTANCES, DEFAULTS } = await load('lib/config.js');

let failures = 0;
function check(name, condition) {
  console.log(`${condition ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!condition) failures += 1;
}

// 1. Pasteboard / Clipboard capture flow
check('clipboard source is registered with tint', SOURCE.clipboard && SOURCE.clipboard.tint === 'emerald');

const clip1 = makeCapture({
  source: 'clipboard',
  title: 'Error Log from Terminal',
  detail: 'Clipboard',
  body: 'Uncaught TypeError: Cannot read properties of undefined',
});

check('clipboard capture creates valid UUID', typeof clip1.id === 'string' && clip1.id.length > 20);
check('clipboard capture is enabled by default', clip1.enabled === true);

const composedWithClip = compose('Diagnose this issue', [clip1]);
check('prompt leads with instruction', composedWithClip.startsWith('Diagnose this issue\n\n'));
check('prompt wraps clipboard context block', composedWithClip.includes('--- Clipboard: Error Log from Terminal ---'));
check('prompt body contains clipboard content', composedWithClip.includes('Uncaught TypeError: Cannot read properties of undefined'));

// 2. Multi-source combination: page + selection + clipboard
const pageCap = makeCapture({ source: 'page', title: 'BU Course Search', url: 'https://bu.edu/courses', body: 'CS 506: Data Science' });
const multiComposed = compose('Compare these', [pageCap, clip1]);
check('combines multiple sources in order', multiComposed.indexOf('BU Course Search') < multiComposed.indexOf('Error Log'));
check('totalChars sums enabled sources accurately', totalChars([pageCap, clip1]) === (pageCap.body.length + clip1.body.length));

// 3. Agent routing flow
const testOrigin = INSTANCES.test.origin;
const agentId = 'agent_bu_syllabus_helper';

check('parseAgentId handles deep links', parseAgentId(`${testOrigin}/c/new?agent_id=${agentId}`) === agentId);
check('parseAgentId handles /agents/ path', parseAgentId(`${testOrigin}/agents/${agentId}`) === agentId);

const deepChat = chatURL(testOrigin, agentId);
check('chatURL targets new chat with agent_id query param', deepChat === `${testOrigin}/c/new?agent_id=${agentId}`);

const autoPromptUrl = promptURL(testOrigin, { agentId, text: 'Hello', autoSend: true });
check('promptURL carries agent_id and submit=true', autoPromptUrl.includes(`agent_id=${agentId}`) && autoPromptUrl.includes('submit=true'));

// 4. Discovered agents syncing
let store = { agents: [] };
globalThis.chrome = {
  storage: {
    sync: {
      get: async (k) => ({ [k]: undefined }),
      set: async () => {},
      remove: async () => {},
    },
    local: {
      get: async (k) => ({ [k]: store[k] }),
      set: async (obj) => { Object.assign(store, obj); },
    },
  },
};

await mergeDiscoveredAgents([
  { id: 'agent_course_adviser', name: 'Course Adviser', description: 'Degree roadmap assistant' },
  { id: 'agent_writing_tutor', name: 'Writing Tutor', description: 'Essay feedback assistant' },
]);

check('merged 2 agents into local storage', store.agents.length === 2);
check('agent descriptions stored', store.agents[0].description === 'Degree roadmap assistant');

// Merge again with duplicate and new agent
await mergeDiscoveredAgents([
  { id: 'agent_course_adviser', name: 'Course Adviser' },
  { id: 'agent_financial_aid', name: 'BU Aid Bot' },
]);
check('no duplicates on subsequent syncs', store.agents.length === 3);

// 5. Failure code coverage
const failureCodes = [
  'unsupported-page',
  'no-access',
  'no-content',
  'empty-selection',
  'empty-page',
  'empty-prompt',
  'composer-not-found',
  'no-content-script',
  'busy',
  'signed-out',
  'send-unavailable',
  'clipboard-empty',
  'clipboard-error',
  'no-agents-found',
  'generation-timeout',
  'answer-lost',
  'generation-stopped',
  'generation-failed',
  'bridge-missing',
  'bridge-failed',
  'agents-api',
  'empty-note',
  'no-ticket',
  'no-form',
  'not-saved',
  'unsaved-changes',
  'form-unchecked',
  'destination-changed',
  'wrong-ticket',
  'no-session',
  'post-failed',
];

for (const code of failureCodes) {
  check(`failure message defined for '${code}'`, describe(code) !== 'Something went wrong.' && describe(code).length > 0);
}

// 6. Posting a drafted reply or work note onto the open ticket
const replyPost = journalForAction('reply');
const notePost = journalForAction('work-note');
check('reply posts as a client comment', replyPost?.field === 'comments' && replyPost.clientVisible === true);
check('work note posts internally', notePost?.field === 'work_notes' && notePost.clientVisible === false);
check('triage is not a journal post', journalForAction('triage') === null);
check('summarize is not a journal post', journalForAction('summarize') === null);

check('plain note trims', splitNote('  hello  ').note === 'hello');
check('plain note unwraps one fence', splitNote('```text\nhello\n```').note === 'hello');
check('a fence inside a note is not taken as a wrapper', splitNote('See ```code``` below').note === 'See code below');

// Only the note is posted. What TerrierChat says to the analyst stays in the panel.
const chatty = [
  'This ticket stays in CTS -- no escalation needed. Here is the draft work note:',
  '',
  '---',
  '',
  '**--- Work Note (Internal, CTS only) ---**',
  '',
  '**Device:** LAB-PC-0001 | **User:** Pat Example',
  '',
  '**Next step:** Schedule the in-place upgrade with Pat Example.',
  '',
  '---',
  '',
  'Ready to paste into the work notes field. Let me know if you want any changes before you post it.',
].join('\n');
const split = splitNote(chatty);
check('an unmarked draft drops the lead-in', !split.note.includes('Here is the draft') && !split.note.includes('stays in CTS'));
check('an unmarked draft drops the offer to change it', !split.note.includes('Ready to paste') && !split.note.includes('Let me know'));
check('an unmarked draft drops its title line and separators', !split.note.includes('Work Note (Internal') && !split.note.includes('---'));
check('an unmarked draft posts plain text, not Markdown', !split.note.includes('**') && split.note.startsWith('Device: LAB-PC-0001'));
check('the lead-in and sign-off stay for the analyst', split.aside.includes('stays in CTS') && split.aside.includes('Ready to paste'));
check('the panel is told it had to guess', split.source === 'cleaned');

const marked = splitNote(`Sure.\n${NOTE_OPEN}\nHi Pat,\n\nThe **printer** is back online.\n\nThanks,\nAlex\n${NOTE_CLOSE}\nI kept it short. Want it more formal?`);
check('marked notes post only what is between the markers', marked.note === 'Hi Pat,\n\nThe printer is back online.\n\nThanks,\nAlex' && marked.source === 'markers');
check('text outside the markers is an aside', marked.aside.includes('Sure.') && marked.aside.includes('more formal'));

const clientClose = splitNote('Hi Pat,\n\nThe upgrade is set for Tuesday. Let me know if you have any questions.\n\nThanks,\nAlex');
check('a reply keeps its own closing line', clientClose.note.includes('Let me know if you have any questions.') && clientClose.source === 'whole');
const lastLine = splitNote('Hi Pat,\n\nWe will swap the PC on Tuesday. Let me know if that time does not work.');
check('a closing question to the client is not an aside', lastLine.note.endsWith('does not work.'));

check('plain text keeps list dashes and drops emphasis', toPlainText('* **one**\n* _two_\n# Head') === '- one\n- two\nHead');
check('plain text keeps a link target', toPlainText('[KB0012345](https://example.edu/kb)') === 'KB0012345 (https://example.edu/kb)');
check('plain text flattens a table', toPlainText('| a | b |\n|---|---|\n| 1 | 2 |') === 'a - b\n1 - 2');

const asks = postingInstruction(journalForAction('work-note'));
check('a postable question asks for markers', asks.includes(NOTE_OPEN) && asks.includes(NOTE_CLOSE));
check('a postable question forbids Markdown and meta text inside the note', /no Markdown/.test(asks) && /Here is the draft/.test(asks));
check('a reply question says the client reads it', postingInstruction(journalForAction('reply')).includes('client reads it'));
check('triage gets no posting format', postingInstruction(journalForAction('triage')) === '');

const panelSource = readFileSync(join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
check('the panel posts the note draft, not the whole answer', panelSource.includes('postRequest({ field: spec.field, text: answer.note') && !panelSource.includes('text: answerRaw, expectNumber'));

/** The source of one top-level function in the panel, braces matched. */
function fnBody(src, name) {
  const start = src.search(new RegExp(`(async )?function ${name}\\(`));
  if (start < 0) return '';
  const open = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return '';
}
const postFn = fnBody(panelSource, 'postCurrentAnswer');
check('a post remembers the page it was clicked on, not whatever the panel shows when it lands',
  Boolean(postFn) && !/rememberAnswer\(shownURL/.test(postFn) && /const postURL = [^;]+;[\s\S]*await[\s\S]*rememberAnswer\(postURL/.test(postFn)
  && postFn.indexOf('const postURL') < postFn.indexOf('await'));
const handoffFn = fnBody(panelSource, 'sendHandoff');
check('Send to CTS Recipes labels the answer with the asked ticket and URL',
  Boolean(handoffFn) && /title: answer\.ticket/.test(handoffFn) && /url: answer\.url/.test(handoffFn));

// 7. One answer object: its phases move only along the allowed transitions.
const { ANSWER_PHASES, ANSWER_TRANSITIONS, emptyAnswer, canMove, moveAnswer, isAsking, restoredAnswer } = await load('lib/answer.js');
const allowed = {
  idle: ['asking'],
  asking: ['streaming', 'answered', 'error'],
  streaming: ['answered', 'error'],
  answered: ['asking', 'posting'],
  error: ['asking'],
  posting: ['posted', 'answered', 'asking'],
  posted: ['asking'],
};
check('the answer has exactly the seven phases', JSON.stringify(ANSWER_PHASES) === JSON.stringify(Object.keys(allowed)));
check('the allowed transitions are exactly these', JSON.stringify(ANSWER_TRANSITIONS) === JSON.stringify(allowed));
for (const from of Object.keys(allowed)) {
  for (const to of Object.keys(allowed)) {
    if (allowed[from].includes(to)) continue;
    check(`an answer cannot move ${from} -> ${to}`, !canMove(from, to) && moveAnswer({ ...emptyAnswer(), phase: from }, to) === null);
  }
}
check('a post never starts while asking or streaming', !canMove('asking', 'posting') && !canMove('streaming', 'posting') && !canMove('idle', 'posting') && !canMove('error', 'posting'));
check('posted only follows posting', Object.keys(allowed).filter((f) => canMove(f, 'posted')).join() === 'posting');
const fresh = emptyAnswer();
check('a new answer is idle with no ticket, url, or note', fresh.phase === 'idle' && !fresh.url && !fresh.ticket && !fresh.note && fresh.armed === false);
const askingA = moveAnswer(fresh, 'asking', { askId: 'a1', url: 'https://x.example/t' });
check('starting an ask keeps its id and url and does not mutate the old answer', askingA.phase === 'asking' && askingA.askId === 'a1' && askingA.url === 'https://x.example/t' && fresh.phase === 'idle');
check('asking and streaming count as asking', isAsking(askingA) && isAsking({ phase: 'streaming' }) && !isAsking({ phase: 'answered' }));
const armedA = { ...moveAnswer(askingA, 'answered', { ticket: 'INC001', actionId: 'work-note' }), armed: true };
const postingA = moveAnswer(armedA, 'posting');
check('an armed answer can post, keeping its url and ticket, and is disarmed', postingA.phase === 'posting' && postingA.url === askingA.url && postingA.ticket === 'INC001' && postingA.armed === false);
check('a saved answer is not restored over a running ask', restoredAnswer(askingA, { text: 'x' }, 'u') === null);
check('a saved posted answer restores as posted', restoredAnswer(fresh, { text: 'x', posted: true, ticketNumber: 'INC2', actionId: 'reply' }, 'u').phase === 'posted');

const panelPhases = panelSource.slice(0, panelSource.indexOf('// --------------------------------------------------------------------- render'));
check('the panel keeps no loose answer flags', !/^let (asking|stopped|posting|postArmed|postArmedAt|answerPosted|answerTicket|answerURL|answerActionId|noteDraft)\b/m.test(panelPhases));
check('the panel holds one answer object', /^let answer = emptyAnswer\(\);/m.test(panelSource));
check('a post starts only from answered', /answer\.phase !== 'answered'/.test(fnBody(panelSource, 'postCurrentAnswer')));

const ready = postRequest({ field: 'comments', text: 'Thanks, this is fixed.', expectNumber: 'INC001' });
check('post request keeps the note and the ticket', ready.ok && ready.text === 'Thanks, this is fixed.' && ready.expectNumber === 'INC001');
check('post request refuses an empty note', postRequest({ field: 'comments', text: '  ', expectNumber: 'INC001' }).reason === 'empty-note');
check('post request refuses a missing ticket', postRequest({ field: 'work_notes', text: 'Checked the queue.', expectNumber: '' }).reason === 'no-ticket');
// The panel already split the note and the analyst may have edited it: post exactly what is shown.
const shown = 'Note\nHere is what was done:\nReset the password and confirmed sign-in.\nLet me know if you\'d like any changes to the account.';
check('post request does not re-split an already shown note', postRequest({ field: 'work_notes', text: shown, expectNumber: 'INC001' }).text === shown);
const ruled = 'Step one: rebooted.\n---\nStep two: reimaged the drive and restored the profile.';
check('post request keeps every block around a separator', postRequest({ field: 'work_notes', text: ruled, expectNumber: 'INC001' }).text.includes('Step one: rebooted.'));
const edited = '  # Literal heading\n`hostname` **literal** [label](https://example.org)\n  ';
for (const field of ['comments', 'work_notes']) {
  const prepared = postRequest({ field, text: edited, expectNumber: 'INC001' });
  check(`${field} preserves edits through panel and worker validation`, postRequest(prepared).text === edited);
}
check('post request refuses any other field', postRequest({ field: 'state', text: 'no', expectNumber: 'INC001' }).reason === 'unknown-message');

const chosen = choosePostResult([
  { result: { ok: false, reason: 'no-form' } },
  { result: { ok: true, number: 'INC001', field: 'comments', confirmed: true } },
]);
check('post result ignores frames that are not the form', chosen.ok && chosen.number === 'INC001');
check('post result reports no form when every frame misses', choosePostResult([{ result: { ok: false, reason: 'no-form' } }]).reason === 'no-form');
check('post result surfaces a wrong ticket', choosePostResult([{ reason: 'wrong-ticket', number: 'INC002' }]).reason === 'wrong-ticket');

// Run the injected function as a standalone script. No live form or network.
async function simulateForm({ modified, journal = '', hiddenJournal = false, editDuring = false, editAfter = false }) {
  const gf = {
    modified, getTableName: () => 'incident', getUniqueValue: () => 'a'.repeat(32),
    getValue: () => 'INC001',
  };
  let reloads = 0;
  let requests = 0;
  let timer;
  const sandbox = {
    window: { g_form: gf, g_ck: 'mock' },
    document: { querySelectorAll: () => [{ value: journal, getClientRects: () => hiddenJournal ? [] : [{}] }] },
    location: { reload: () => reloads++ },
    setTimeout: (callback) => { timer = callback; },
    fetch: async () => {
      requests++;
      if (editDuring) gf.modified = true;
      return { ok: true, json: async () => ({ result: [] }) };
    },
  };
  const post = vm.runInNewContext(`(${postJournalInPage})`, sandbox);
  const result = await post(ready);
  if (editAfter) gf.modified = true;
  timer?.();
  return { result, requests, reloads };
}
for (const state of [{ modified: true }, { modified: false, journal: 'Draft in ServiceNow' }, {}]) {
  const { result, requests, reloads } = await simulateForm(state);
  check(`dirty or unverifiable form blocks all requests: ${JSON.stringify(state)}`,
    !result.ok && ['unsaved-changes', 'form-unchecked'].includes(result.reason) && !requests && !reloads);
}
for (const state of [{ editDuring: true }, { editAfter: true }, {}]) {
  const { result, reloads } = await simulateForm({ modified: false, ...state });
  check(`reload only if still clean: ${JSON.stringify(state)}`, result.ok && reloads === (state.editDuring || state.editAfter ? 0 : 1));
}
{
  const { result, requests } = await simulateForm({ modified: false, journal: 'Hidden leftover', hiddenJournal: true });
  check('a hidden journal leftover does not block a clean form', result.ok && requests >= 1);
}
{
  const consume = fnBody(panelSource, 'consumePending');
  const stale = consume.indexOf('PENDING_ASK_MAX_MS');
  const keep = consume.indexOf('Keep the queued question');
  const take = consume.lastIndexOf("chrome.storage.session.remove('pendingAsk')");
  check('a queued question stays until the original page is back', stale >= 0 && keep > stale && take > keep);
}

// Drafts and answer history are session-only and isolated by panel and ticket.
const session = {};
chrome.storage.session = {
  get: async (keys) => structuredClone(Object.fromEntries(keys.map((key) => [key, session[key]]))),
  set: async (values) => Object.assign(session, structuredClone(values)),
};
const url = 'https://example.org/incident.do?sys_id=abc';
const key = pageKey(url, 'INC001');
const other = pageKey(url, 'INC002');
check('the same ticket is recognized across link variants', key === pageKey(`${url}&view=classic`, 'INC001'));
check('ticket number alone cannot mix sites', key !== pageKey('https://other.example/ticket', 'INC001'));
check('ordinary pages retain their full URLs', pageKey(url) !== pageKey(`${url}&view=classic`));
check('an unreadable ticket URL still gets a history key', pageKey('not a url', 'INC001') === 'page:not a url');
const panel = await openHistory('w1');
const entry = { id: 'first', text: '[[NOTE]]Original[[/NOTE]]', ticketNumber: 'INC001', actionId: 'reply' };
await panel.save(url, entry);
await panel.saveQuestion(key, 'A question in progress');
await panel.edit(entry.id, edited);
const reopened = await openHistory('w1');
check('closing without blur preserves both drafts', reopened.question(key) === 'A question in progress' && reopened.current(key).note === edited);
check('a different ticket does not inherit drafts or history', !reopened.current(other) && !reopened.question(other));
check('a different window does not inherit history', !(await openHistory('w2')).current(key));
await reopened.save(url, { ...entry, id: 'second' });
await reopened.edit('second', '');
check('an intentionally blank edit never restores the original note', reopened.current(key).note === '');
await reopened.save(url, { ...entry, note: edited, posted: true });
check('a late post updates only its own entry', reopened.list(key).length === 2 && reopened.current(key).id === 'second');
await reopened.select(key, 'first');
await reopened.edit('first', 'ignored');
const posted = (await openHistory('w1')).current(key);
check('restored posts stay read-only and never pick up later edits', posted.note === edited && restoredAnswer(fresh, posted, url).phase === 'posted');
await reopened.remove('first');
check('clearing an answer keeps the other answers', reopened.list(key).length === 1 && reopened.current(key).id === 'second');
for (let i = 0; i < 10; i++) await reopened.save(url, { ...entry, id: `answer-${i}` });
check('the latest eight answers are retained per ticket', reopened.list(key).length === 8 && reopened.current(key).id === 'answer-9');
check('evicted answers leave no orphan draft', !Object.hasOwn(session['drafts:w1'].notes, 'second'));

const layout = [{ id: 'reply', visible: true }, { id: 'triage', visible: false }, { id: 'removed', visible: true }];
const customized = visibleActions(TICKET_ACTIONS, layout);
check('custom order hides unchecked actions and adds new recipes', customized.map((a) => a.id).join() === 'reply,work-note,summarize');
check('only the first visible action is primary', customized[0].primary && customized.filter((a) => a.primary).length === 1);
check('customizing never edits recipe prompts or defaults', customized[0].prompt === TICKET_ACTIONS[1].prompt && TICKET_ACTIONS[0].primary);
check('an outdated layout cannot hide all actions', visibleActions([TICKET_ACTIONS[0]], layout)[0]?.primary);

console.log(failures ? `\n${failures} failing.` : '\nAll integration flow tests passed.');
process.exit(failures ? 1 : 0);
