/**
 * Plain-English text for every failure code the extension can produce.
 *
 * The service worker shows these as a toast in the page; the side panel shows
 * them in its status line. One table so the two never drift apart.
 */

const REASONS = {
  'unsupported-page': 'TerrierChat cannot read this kind of page.',
  'no-access': 'Allow access to this site in the panel, then try again.',
  'no-content': 'Couldn’t read this page. Reload it and try again.',
  'empty-selection': 'Select some text first.',
  'empty-page': 'This page has no readable text.',
  'empty-prompt': 'There is nothing to send.',
  'composer-not-found': 'Could not find the TerrierChat message box. The site may have changed.',
  'no-content-script': 'The TerrierChat tab didn’t respond. Reload it and try again.',
  'unknown-message': 'Companion couldn’t complete this action. Reopen the panel and try again.',
  exception: 'Companion couldn’t complete this action. Try again.',
  busy: 'TerrierChat is still answering. Wait for it to finish.',
  'signed-out': 'Sign in with BU Login, then return here and try again.',
  'send-unavailable': 'Your question is ready in the TerrierChat tab. Select Send there.',
  'clipboard-empty': 'The clipboard is empty or contains no text. Copy some text first.',
  'clipboard-error': 'Couldn’t read the clipboard. Check clipboard access and try again.',
  'no-agents-found': 'No agents found in the open TerrierChat tab. Sign in and sync again.',
  'agents-api': 'TerrierChat did not return the agent list. Open TerrierChat, sign in, and try again.',
  'generation-timeout': 'TerrierChat took too long. Check the TerrierChat tab before asking again.',
  'generation-stopped': 'Answer generation was cancelled.',
  'answer-lost': 'The answer did not come back from the TerrierChat tab. Open the tab to read it, or ask again.',
  'generation-failed': 'TerrierChat couldn’t finish the answer. Try asking again.',
  'bridge-missing': 'Open TerrierChat Menu on your Mac once, then try again.',
  'bridge-failed': 'Couldn’t reach TerrierChat Menu. Open it on your Mac and try again.',
  'empty-note': 'There is no text to post.',
  'no-ticket': 'Open the ticket this draft belongs to, then post it.',
  'no-form': 'The ticket form is not open in this tab.',
  'not-saved': 'This form has no saved record yet. Save the ticket once, then post.',
  'unsaved-changes': 'Not posted. Save your changes in ServiceNow first, then post this draft.',
  'form-unchecked': 'Not posted. Companion couldn’t check for unsaved changes. Copy the draft into ServiceNow instead.',
  'destination-changed': 'Not sent. The environment, agent or conversation setting changed. Review your question again.',
  'wrong-ticket': 'This draft is for a different ticket than the one open in the tab.',
  'no-session': 'Sign in to ServiceNow, then reopen the ticket.',
  'post-failed': 'Couldn’t confirm the post. Check the ticket’s activity before trying again.',
};

export function describe(reason, fallback = 'Something went wrong.') {
  return Object.hasOwn(REASONS, reason) ? REASONS[reason] : fallback;
}
