import { actionLayout, actionsFor, visibleActions } from '../lib/actions.js';

const keys = { ticket: 'quickActions:ticket', page: 'quickActions:page' };
const kindFor = (page) => page?.kind === 'ticket' ? 'ticket' : 'page';
let preferences = {};

export async function loadLayouts(refresh) {
  preferences = await chrome.storage.local.get(Object.values(keys));
  chrome.storage.local.onChanged.addListener((changes) => {
    for (const key of Object.values(keys)) {
      if (!changes[key]) continue;
      preferences[key] = changes[key].newValue;
      refresh();
    }
  });
}

export function panelActions(page, catalog) {
  return visibleActions(actionsFor(page, catalog), preferences[keys[kindFor(page)]]);
}

/** Edit a local copy. Cancel and Escape leave the saved layout untouched. */
export function customizeActions(page, catalog) {
  const dialog = document.getElementById('customize');
  const list = document.getElementById('action-list');
  const save = document.getElementById('save-actions');
  const reset = document.getElementById('reset-actions');
  const status = document.getElementById('action-status');
  const kind = kindFor(page);
  const key = keys[kind];
  const actions = actionsFor(page, catalog);
  let rows = actionLayout(actions, preferences[key]);
  let useDefaults = false;
  if (dialog.open) return;
  document.getElementById('customize-title').textContent = kind === 'ticket' ? 'Ticket actions' : 'Page actions';

  function moveButton(index, direction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'round ghost';
    button.textContent = direction < 0 ? '↑' : '↓';
    button.title = `Move ${rows[index].label} ${direction < 0 ? 'up' : 'down'}`;
    button.setAttribute('aria-label', button.title);
    const next = index + direction;
    button.disabled = !rows[next];
    button.addEventListener('click', () => {
      [rows[index], rows[next]] = [rows[next], rows[index]];
      useDefaults = false;
      render();
      const moved = list.children[next];
      const arrow = direction < 0 ? moved.children[1] : moved.children[2];
      (arrow.disabled ? moved.querySelector('input') : arrow).focus();
    });
    return button;
  }

  function render() {
    list.replaceChildren();
    const enabled = rows.filter((row) => row.visible);
    status.textContent = enabled.length ? `Primary action: ${enabled[0].label}` : 'Choose at least one action.';
    save.disabled = !enabled.length;
    rows.forEach((row, index) => {
      const item = document.createElement('div');
      item.className = 'action-choice';
      const label = document.createElement('label');
      label.className = 'check';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = row.visible;
      checkbox.addEventListener('change', () => {
        row.visible = checkbox.checked;
        useDefaults = false;
        render();
        list.children[index].querySelector('input').focus();
      });
      label.append(checkbox, row.label);
      item.append(label, moveButton(index, -1), moveButton(index, 1));
      list.append(item);
    });
  }

  reset.onclick = () => {
    rows = actionLayout(actions);
    useDefaults = true;
    render();
  };
  save.onclick = async () => {
    save.disabled = true;
    try {
      if (useDefaults) await chrome.storage.local.remove(key);
      else await chrome.storage.local.set({ [key]: rows.map(({ id, visible }) => ({ id, visible })) });
      dialog.close();
    } catch {
      save.disabled = false;
      status.textContent = 'Couldn’t save your actions. Try again.';
    }
  };
  render();
  dialog.showModal();
}
