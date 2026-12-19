/** Settings, plus a place to see and revoke the site access the panel asked for. */

import { INSTANCES, getSettings, setSettings, DEFAULTS } from '../lib/config.js';
import { loadAgents, removeAgent } from '../lib/agents.js';
import { describe } from '../lib/messages.js';

const el = {
  instance: document.getElementById('instance'),
  instanceNote: document.getElementById('instance-note'),
  newChat: document.getElementById('new-chat'),
  maxChars: document.getElementById('max-chars'),
  maxCharsError: document.getElementById('max-chars-error'),
  agents: document.getElementById('agents'),
  noAgents: document.getElementById('no-agents'),
  syncAgents: document.getElementById('sync-agents'),
  origins: document.getElementById('origins'),
  noOrigins: document.getElementById('no-origins'),
  status: document.getElementById('status'),
};

/** Confirmations clear quickly; errors stay long enough to read. */
function say(message, tone = 'info') {
  el.status.textContent = message;
  el.status.dataset.tone = tone;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => {
    el.status.textContent = '';
  }, tone === 'error' ? 10_000 : 4000);
}

/** Origins the extension was granted at runtime — the two TerrierChat hosts are
 *  in the manifest and cannot be revoked, so they are not listed here. */
async function renderOrigins() {
  const granted = await chrome.permissions.getAll();
  const manifestHosts = new Set(chrome.runtime.getManifest().host_permissions ?? []);
  const optional = (granted.origins ?? []).filter((o) => !manifestHosts.has(o));

  el.origins.replaceChildren();
  el.noOrigins.hidden = optional.length > 0;

  for (const origin of optional) {
    const li = document.createElement('li');
    li.className = 'chip glass';

    const label = document.createElement('div');
    label.className = 'chip-title';
    label.textContent = origin;

    const revoke = document.createElement('button');
    revoke.type = 'button';
    revoke.className = 'link-btn';
    revoke.textContent = 'Revoke';
    revoke.addEventListener('click', async () => {
      revoke.disabled = true;
      try {
        const removed = await chrome.permissions.remove({ origins: [origin] });
        await renderOrigins();
        say(removed ? `Access revoked for ${origin}` : `Couldn’t revoke access to ${origin}.`, removed ? 'ok' : 'error');
      } catch {
        say('Couldn’t revoke access. Check your browser’s extension settings.', 'error');
      } finally {
        revoke.disabled = false;
      }
    });

    li.append(label, revoke);
    el.origins.append(li);
  }
}

async function renderAgents() {
  const agents = await loadAgents();
  el.agents.replaceChildren();
  el.noAgents.hidden = agents.length > 0;

  for (const agent of agents) {
    const li = document.createElement('li');
    li.className = 'chip glass';

    const body = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'chip-title';
    name.textContent = agent.name;
    const id = document.createElement('div');
    id.className = 'chip-meta';
    const where = Object.values(INSTANCES).find((instance) => instance.origin === agent.origin);
    id.textContent = [where?.label, agent.description, agent.id].filter(Boolean).join(' · ');
    body.append(name, id);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link-btn';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      await removeAgent(agent.id, agent.origin);
      const { instance, agentId } = await getSettings();
      if (agentId === agent.id && (!agent.origin || agent.origin === INSTANCES[instance].origin)) {
        await setSettings({ agentId: null });
      }
      await renderAgents();
      say(`Removed ${agent.name}`);
    });

    li.append(body, remove);
    el.agents.append(li);
  }
}

function describeInstance(id) {
  const instance = INSTANCES[id];
  if (!instance) return '';
  return id === 'test'
    ? `Test environment: ${instance.origin}. Look for the TEST badge in the panel.`
    : `BU’s default environment (Prod): ${instance.origin}`;
}

async function init() {
  for (const instance of Object.values(INSTANCES)) {
    const option = document.createElement('option');
    option.value = instance.id;
    option.textContent = instance.label;
    el.instance.append(option);
  }

  const settings = await getSettings();
  el.instance.value = settings.instance;
  el.instanceNote.textContent = describeInstance(settings.instance);
  el.newChat.checked = settings.newChatPerSend;
  el.maxChars.value = settings.maxPageChars;

  await renderAgents();
  await renderOrigins();
}

el.instance.addEventListener('change', async () => {
  await setSettings({ instance: el.instance.value, agentId: null });
  el.instanceNote.textContent = describeInstance(el.instance.value);
  say('Saved');
});

el.newChat.addEventListener('change', async () => {
  await setSettings({ newChatPerSend: el.newChat.checked });
  say('Saved');
});

el.maxChars.addEventListener('change', async () => {
  const value = Number(el.maxChars.value);
  if (!Number.isInteger(value) || value < 1000 || value > 200000) {
    const { maxPageChars } = await getSettings();
    el.maxChars.value = maxPageChars ?? DEFAULTS.maxPageChars;
    el.maxCharsError.textContent = `Enter a whole number from 1,000 to 200,000. The limit is still ${Number(el.maxChars.value).toLocaleString()}.`;
    el.maxCharsError.hidden = false;
    el.maxChars.setAttribute('aria-invalid', 'true');
    return;
  }
  el.maxCharsError.hidden = true;
  el.maxChars.removeAttribute('aria-invalid');
  await setSettings({ maxPageChars: value });
  say('Saved', 'ok');
});

document.getElementById('sign-in').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'TG_SIGN_IN' }).catch(() => null);
  say(res?.ok ? 'BU Login opened in a new tab.' : describe(res?.reason), res?.ok ? 'ok' : 'error');
});

el.syncAgents?.addEventListener('click', async () => {
  say('Syncing agents from TerrierChat…');
  el.syncAgents.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'TG_SYNC_AGENTS' });
    if (res?.ok) {
      await renderAgents();
      say(res.source === 'api'
        ? `Found ${res.discoveredCount} agent${res.discoveredCount === 1 ? '' : 's'} in your TerrierChat account.`
        : `The account list was unavailable. Found ${res.discoveredCount} agent${res.discoveredCount === 1 ? '' : 's'} on the open page.`);
    } else {
      say(describe(res?.reason), 'error');
    }
  } catch (err) {
    say(String(err), 'error');
  } finally {
    el.syncAgents.disabled = false;
  }
});

chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.agents) void renderAgents();
});
chrome.storage.sync.onChanged.addListener((changes) => {
  const instance = changes.instance?.newValue;
  if (INSTANCES[instance]) {
    el.instance.value = instance;
    el.instanceNote.textContent = describeInstance(instance);
  }
});
chrome.permissions.onAdded.addListener(() => void renderOrigins());
chrome.permissions.onRemoved.addListener(() => void renderOrigins());

void init();
