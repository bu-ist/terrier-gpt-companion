/** One panel per Chrome window or Safari dock. No draft or answer goes to disk. */
export function historyKeys(scope) {
  return [`answers:${scope}`, `drafts:${scope}`];
}

export function pageKey(url, ticketNumber) {
  if (!url) return '';
  if (!ticketNumber) return `page:${url}`;
  try {
    const origin = new URL(url).origin;
    if (origin && origin !== 'null') return `ticket:${origin}:${ticketNumber}`;
  } catch {}
  return `page:${url}`;
}

/** Used when session storage is unavailable, so the panel still opens. */
export function memoryHistory() {
  return {
    list: () => [],
    current: () => undefined,
    select: async () => {},
    question: () => '',
    saveQuestion: async () => {},
    edit: async () => {},
    save: async () => {},
    remove: async () => {},
  };
}

const MAX_ANSWERS = 40;
const MAX_PER_PAGE = 8;
const MAX_QUESTIONS = 20;

/** The panel owns this scope. Keep edits separate so typing never rewrites all answer text. */
export async function openHistory(scope) {
  const [answersKey, draftsKey] = historyKeys(scope);
  const stored = await chrome.storage.session.get([answersKey, draftsKey]);
  let entries = stored[answersKey] ?? [];
  const drafts = stored[draftsKey] ?? { questions: {}, notes: {}, selected: {} };

  // Start the storage operation inside the input event, before a panel can close.
  const saveDrafts = () => chrome.storage.session.set({ [draftsKey]: drafts });

  function saveEntries() {
    const ids = new Set(entries.map((item) => item.id));
    for (const id of Object.keys(drafts.notes)) {
      if (!ids.has(id)) delete drafts.notes[id];
    }
    for (const [key, id] of Object.entries(drafts.selected)) {
      if (!ids.has(id)) delete drafts.selected[key];
    }
    return chrome.storage.session.set({ [answersKey]: entries, [draftsKey]: drafts });
  }

  function list(key) {
    return entries.filter((item) => item.key === key).map((item) => ({
      ...item,
      note: item.posted ? item.note : drafts.notes[item.id] ?? item.note,
    }));
  }

  return {
    list,
    current(key) {
      const items = list(key);
      return items.find((item) => item.id === drafts.selected[key]) ?? items[0];
    },
    select(key, id) {
      if (!entries.some((item) => item.key === key && item.id === id)) return;
      drafts.selected[key] = id;
      return saveDrafts();
    },
    question: (key) => drafts.questions[key] ?? '',
    saveQuestion(key, text) {
      if (!key) return;
      delete drafts.questions[key];
      if (text) drafts.questions[key] = text;
      const keys = Object.keys(drafts.questions);
      if (keys.length > MAX_QUESTIONS) delete drafts.questions[keys[0]];
      return saveDrafts();
    },
    edit(id, text) {
      const item = entries.find((entry) => entry.id === id);
      if (!item || item.posted) return;
      drafts.notes[id] = text;
      drafts.selected[item.key] = id;
      return saveDrafts();
    },
    save(url, entry) {
      const key = pageKey(url, entry.ticketNumber);
      if (!key || !entry.id) return;
      const index = entries.findIndex((item) => item.id === entry.id);
      if (index >= 0) {
        // A late post acknowledgement belongs to its own answer, not a newer draft.
        if (entries[index].posted) return;
        entries[index] = { ...entries[index], ...entry };
        if (entry.posted) delete drafts.notes[entry.id];
      } else {
        let count = 0;
        entries = [{ ...entry, key, at: Date.now() }, ...entries]
          .filter((item) => item.key !== key || ++count <= MAX_PER_PAGE)
          .slice(0, MAX_ANSWERS);
        drafts.selected[key] = entry.id;
      }
      return saveEntries();
    },
    remove(id) {
      entries = entries.filter((item) => item.id !== id);
      return saveEntries();
    },
  };
}
