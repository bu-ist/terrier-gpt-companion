# TerrierChat Companion

Developed by bmatute@bu.edu for BU-IST-CTS.
Author: Brian Matute Diaz.

A Chrome extension that reads the page you are on — a ServiceNow ticket, or any other
page — asks [TerrierChat](https://terriergpt.bu.edu), and shows the answer beside that page.

It is the browser half of the same idea as the
[TerrierChat menu bar app](../terrier-gpt-menubar): context goes in, an answer comes out.
The Mac app is better at everything outside the browser (Finder, Notes, Reminders, Calendar,
any app with selectable text). This is better at the web, and it works on Windows,
Linux and ChromeOS, which the Mac app never will.

## Why this exists alongside the Mac app

The menu-bar app reads a browser tab over AppleScript. That works, but reading the
*selection* needs the user to turn on "Allow JavaScript from Apple Events" by hand
(Safari: Develop → Developer Settings; Chromium: View → Developer), and reading the whole
article was never practical at all. An extension has the DOM already — no Automation
permission, no hidden menu item, no per-app TCC prompt.

The Mac app also deliberately never types into the chat box, because doing that over
AppleScript meant injecting JavaScript into markup it could not see. Here the injection
is ordinary first-class code pinned to LibreChat's own `data-testid` attributes, and it
fails loudly instead of silently.

| | Menu bar app | This extension |
|---|---|---|
| Read the current browser tab | AppleScript, needs an opt-in for selections | Native |
| Read a full article | Not practical | Native |
| Finder, Notes, Reminders, Calendar | Yes | No |
| Any app with selectable text | Services menu | No |
| Windows / Linux / ChromeOS | No | Yes |
| Put the prompt in the chat box | No, clipboard + ⌘V | Yes |

## What it does

The panel stays on the page you are reading. TerrierChat answers in a background tab.

- **Page card** — title and host, or, on a classic ServiceNow form, the number, state, caller, and short description. The form is read from the `gsft_main` frame, not the navigator around it.
- **Actions** — on a ticket: Triage, Reply, Work note, and Summarize, from the CTS Recipes Tickets shelf (`triage-and-reply`, opted in with `surfaces: ["chrome"]`). Open CTS Recipes once so it can write that list. Until the list is there, the panel uses the same prompts baked in as a fallback and says so. On any other page: Summarize and Explain. The gear menu can hide or reorder these actions. The first visible action is the keyboard shortcut.
- **Review** — every question opens a preview of the exact message, the destination, and the agent before anything is sent. Back leaves the question unsent. If the environment, agent, or conversation setting changes after the preview, the send is refused.
- **Answer** — rendered in the panel with its formatting (headings, lists, tables, code). Copy it, or continue the same conversation in the TerrierChat tab. Asking does not switch away from the ticket, and it does not throw away the page text. Each ticket keeps recent answers and the question you were typing for this session, so switching tabs and coming back brings them back. History reopens an earlier answer from the same ticket.
- **Post on the ticket** — a Reply or Work note answer shows a button that writes that draft onto the open ServiceNow record. Reply is a client comment: the button asks a second time, because ServiceNow emails the client, then the form reloads. Work note stays internal and posts on one click, then the form reloads. If the form has unsaved changes, or Companion cannot tell, the post is refused and the draft stays in the panel. Triage and Summarize stay in the panel. The write uses the signed-in ServiceNow session. It does not click Update.
  Only the note is posted. The companion asks TerrierChat to put the note between `[[NOTE]]` and `[[/NOTE]]` as plain text; anything it says to you (an introduction, "let me know if you want changes") goes outside the markers and shows under *From TerrierChat, not posted*. If the markers are missing, the companion removes the lead-in, the sign-off, separators, title lines, and Markdown, and says so. The note is editable in the panel, and the button posts exactly what the card shows. Copy copies the note too.
- **Context** — a selection on the page, a picked element, the clipboard, or a link, shown as capsules and included with the page. Pick highlights a block; one click adds it. The ticket fields still cover the usual ServiceNow form.
- **Site card** — when the page names a CTS site that is in the local Ask CTS catalog on this Mac, a dimmed Site chip appears. It stays out of the question until you turn it on. The chip is who supports that site, plus the note from the site page that matches the ticket (a printer, a drive). A site with no page names the PR and does not fill the gap. Two sites named about equally stay a list. The books themselves are not in this repo. Rebuild the catalog with `python3 tools/build-site-catalog.py --material …`.
- **To Menu / To Recipes** — under an answer. To Menu writes a handoff file for the menu-bar app. To Recipes also drops that file in the CTS Recipes inbox and opens it. Both stay on this Mac. The menu app has to have been opened once so it can register the bridge.
- **Agents** — the person button in the header. Search by name or description, sync the whole account list, paste an agent's Copy link, or star favorites for the selected environment.
- **Right-click** — *Ask TerrierChat about "…"* opens the panel and asks about the selection. *Open this page in TerrierChat* opens the panel on the current page.
- **Omnibox** — type `tg`, then a space, then the question. The answer comes back in the panel.
- **Keyboard** — `Alt+Shift+T` opens the panel, `Alt+Shift+S` reads the page into it, `Alt+Shift+Y` asks with the primary action.
- **Account** — the gear. Checks whether a TerrierChat tab is open, whether that tab is signed in, and whether CTS Recipes is connected. **Check again** repeats the check. **Sign in with BU Login** opens `/oauth/openid` directly and skips the TerrierChat sign-in page. A signed-out ask or sync opens it for you. Settings is there too.
- **Prod | Test** — Prod is the default, matching the menu bar app. Test shows an amber TEST badge.

## Agents

Open the person button in the header, pick an agent, and the question goes to that agent's conversation.

1. **Sync** (↻) asks LibreChat's own list endpoint, `GET /api/agents?requiredPermission=1`, from inside a
   TerrierChat tab, so it returns every agent the account can use — not only the ones visible on screen.
   The API takes a bearer token that LibreChat keeps in page memory, so the content script mints one the
   way the page does on every load, `POST /api/auth/refresh` with the session cookie. The token never
   leaves that function. If no TerrierChat tab is open, a background one is opened and closed again.
   If the API does not answer, it falls back to reading agent links on the open page and says so.
2. **Search** filters by name, description, or id. Enter picks the first match.
3. **Add** (+) takes the link from the agent's **Copy link** button.
4. Agent ids belong to one instance, so each saved agent remembers its origin and the list shows only the
   agents for Prod or Test, whichever is selected. The list lives in local storage: sync storage caps one
   key at 8 KB, which a synced account list passes at a few dozen agents.

## How the prompt gets there

The prompt is written into the TerrierChat composer. It is not put in the URL. A ticket in the query string would sit in Chrome's history and in the server logs in front of TerrierChat.

Asking uses a background tab the extension opened for this, so the tab you are working in stays put. The user's own TerrierChat conversation is not navigated away. The content script waits until that background tab has finished loading before it types, because a ping during navigation is answered by the page that is about to be thrown away.

The assistant text is read from LibreChat's assistant turn (`.agent-turn`, or `data-testid="assistant-message"` when that build has it). The panel does not treat the prompt it just sent as the answer.

## Where it points

| Instance | Origin |
|---|---|
| TerrierChat — **default** | `https://terriergpt.bu.edu` |
| TerrierChat Test | `https://test.terriergpt-nonprod.bu.edu` |

Both are the same LibreChat build behind BU Login (OpenID). The extension never handles
credentials: it drives the tab you are already signed into.

## Site access

The extension ships with permission for the two TerrierChat origins only — enough to place
a prompt in the composer. It has **no** standing access to the rest of the web.

Reading another page happens one of two ways:

- **Right-click, keyboard shortcut, or the extension icon** — Chrome's `activeTab` grants
  one-off access for that gesture, on that tab. Nothing is stored, nothing is granted.
- **A button in the side panel** — `activeTab` does not apply to clicks inside an extension
  page, so the panel asks for that one origin and says so. Granted sites are listed in
  Settings and can be revoked there.

## Safari

The same code ships as a Safari extension inside TerrierChat Menu (`../terrier-gpt-menubar`, target
**TerrierChat Companion**). This repo is the only source for the web code of both browsers: the menu
app's build runs `node tools/build.mjs safari` from here on every build, so a fix made here reaches
Safari with a Run in Xcode, and Chrome with a reload. Native Safari code (the handoff bridge, signing)
lives in the menu app's `SafariExtension/`.

| | Chrome | Safari |
|---|---|---|
| Panel | Side panel | The same panel docked inside the tab (`content/dock.js`). The toolbar button or `Alt+Shift+T` toggles it; drag its left edge to resize |
| Background | Module service worker | One classic script, built from the same modules |
| To Menu / To Recipes | Python native host started by Chrome | `SafariWebExtensionHandler` in TerrierChat Menu writes the same files |
| Omnibox `tg` | Yes | No (Safari has no omnibox API) |
| Menu asks for the page | Through the host | AppleScript, as before |

To try it: build and run TerrierChat Menu from Xcode, then in Safari turn on Settings → Advanced →
*Show features for web developers*, Develop → *Allow Unsigned Extensions*, and Settings → Extensions →
**TerrierChat Companion**. Give it access to terriergpt.bu.edu and the sites you want it to read.

### Safari on iPhone

TerrierChat for iPhone (`../terrier-gpt-ios`, target **TerrierChat Safari**) carries a third build,
`node tools/build.mjs safari-ios`. It starts from the Safari build, drops context menus and
keyboard commands (iOS has neither), and makes the toolbar button open `popup/`. The popup reads
the page or ServiceNow ticket and **Send to TerrierChat** hands it to the app's extension
(`{op: 'capture'}`), which drops it in the app's context tray. With TerrierChat open on the other
half of the screen it appears there; otherwise the popup offers **Open TerrierChat**. It never
opens the app on its own, because in split view that would push Safari off the screen. The
in-page panel stays available from the popup.

## Install for the pilot

Until the unlisted store listing is live:

1. `chrome://extensions`
2. Turn on **Developer mode**
3. **Load unpacked** → pick this folder

Once it is published unlisted, the store link installs and auto-updates it; the listing is
not searchable and not linked from anywhere public.

## Layout

```
terriergpt-companion/
├── manifest.json
├── service-worker.js          # context menus, commands, omnibox, capture + send
├── lib/
│   ├── config.js              # the two instances, settings
│   ├── prompt.js              # capture model + prompt composition (mirrors the Swift app)
│   ├── extract.js             # page extraction, ServiceNow fields, frame choice
│   ├── actions.js             # ticket and page questions
│   ├── history.js             # session drafts and answer history
│   └── markdown.js            # answer rendering
├── content/composer.js        # the only persistent content script — TerrierChat origins only
├── content/picker.js          # injected when Pick is pressed, then removed from the page flow
├── content/dock.js            # Safari only: docks the panel inside the tab
├── popup/                     # Safari on iOS only: Send to TerrierChat for iPhone
├── sidepanel/                 # panel, review, history, and action layout
├── options/
├── icons/
├── tools/
│   ├── generate_icons.py      # regenerates the PNGs, standard library only
│   ├── validate.mjs           # pre-load checks
│   ├── test-prompt.mjs        # prompt composition tests
│   └── package.sh             # builds the store ZIP
└── store/                     # listing copy, permission justifications, privacy policy
```

## Development

```sh
node tools/validate.mjs        # manifest vs. disk, icon dimensions, CSP, MV3 pitfalls
node tools/test-prompt.mjs     # prompt composition, incl. parity with the Swift app
node tools/test-page.mjs       # ticket formatting, frame choice, actions, markdown
node tools/test-pick.mjs       # element names for Pick
node tools/test-bridge.mjs     # native host handoff and page read
node tools/test-safari.mjs     # Safari build: manifest, bundled worker, dock, native bridge
node tools/test-safari-ios.mjs # Safari on iOS: manifest, popup, Send to TerrierChat for iPhone
node tools/test-ask.mjs        # panel never stalls waiting on an ask
node tools/build.mjs chrome    # → dist/chrome   (or: safari → dist/safari, safari-ios → dist/safari-ios)
python3 tools/generate_icons.py
./tools/package.sh             # → dist/terriergpt-companion-<version>.zip
```

After editing, press the reload button on `chrome://extensions`. Content script changes
also need the TerrierChat tab reloaded.

## Design

The panel uses the same Liquid Glass vocabulary as the menu bar app (`TGDesign.swift`): a faint drifting
mesh behind everything (AmbientBackdrop), translucent surfaces that blur it, a sheen from the top, a lit
rim, and a coloured bloom under each tinted control. Scarlet is the one primary per surface. Secondary
actions are icon buttons with tooltips. Reduce Motion stops the mesh and the breathing dots. Reduce
Transparency swaps the glass for an opaque fill.

## 0.5 fixes

| Symptom | Cause |
|---|---|
| Sync agents found almost nothing | LibreChat 0.8.8 renders agents in the model selector without ids in the DOM, and the marketplace is off on TerrierChat. Sync now uses the account's agent list API |
| "Synced N agents" when nothing was found | The count was the saved list, not what the sync found |
| Sync left a stray TerrierChat tab open | A background tab opened for the sync was never closed |
| A big agent list could not be saved | Sync storage caps a key at 8 KB. Moved to local storage, with migration |
| A Test agent was offered on Prod | Agents had no instance. They now remember their origin |
| Pick did nothing the second time on the same page | Re-injecting `picker.js` threw "Identifier has already been declared". Both content scripts are now wrapped |
| Safari dock opened but clicks/typing did nothing | The panel iframe sat in a **closed** shadow root; Safari did not deliver input. The dock now keeps the iframe in the light DOM |
| A follow-up in the same conversation returned the previous answer | The reader took the last assistant turn on screen. It now counts the turns before Send |
| Answers lost their lists, headings, and tables | The answer was read with `innerText`. It is now converted from the rendered HTML to Markdown |
| The answer vanished after a tab switch, including after Continue in TerrierChat | Any URL change cleared it. Answers are kept per page for the session |
| Send or stop could be missed on LibreChat 0.8.8 | Added `composer-send-button`, `composer-stop-button`, and the new new-chat test ids |
| Agent conversations opened in-app were not remembered | Only `popstate` was watched, and LibreChat navigates with `pushState` |

## Verified in Chrome

Loaded unpacked in Chrome 152 against the test instance. Confirmed working: the manifest
loads with no errors, the side panel renders and tracks the active tab, per-site permission
is requested for one origin and persists, page extraction produces a sized chip, the send
path finds and focuses the TerrierChat tab, and a signed-out instance is reported as such.

The 0.2 panel (ticket card, background ask, answer beside the page) is covered by
`tools/test-page.mjs`. Pick and the menu bridge are covered by `tools/test-pick.mjs`
and `tools/test-bridge.mjs`. The 0.4 catalog (recipe opt-in, host `catalog`, and
the panel choosing those prompts) is covered by the same page and bridge tests.
None of this pass was exercised in Chrome, against a signed-in TerrierChat session,
or against a live ServiceNow incident. Injection still needs that session.

Four bugs were found and fixed in that pass, all of them only visible in a live browser:

| Symptom | Cause |
|---|---|
| The "allow this site" banner stayed after access was granted | `.grant { display: flex }` outranks the UA's `[hidden] { display: none }`, so the `hidden` attribute did nothing. `tools/validate.mjs` now fails on this pattern |
| "The TerrierChat tab did not respond in time" | A manifest-declared content script never reaches a tab that was already open. The service worker now injects it |
| Injecting could answer twice | A content script can arrive from the manifest *and* from that injection. Each load now stamps a token and only the newest listener answers — a plain flag would survive an extension reload and silence every listener |
| A signed-out instance reported "could not find the message box" | Sign-in was detected via LibreChat's `login-button` test id, which belongs to the email/password form. BU runs this instance SSO-only, so it never renders. Detected by route now |

## Known limits

- Several windows: each Chrome window's panel reads, captures, picks, and posts for its own window only, and Safari's dock for its own tab. Context (selection, clipboard, links, picks) is kept per window. All windows share one background TerrierChat tab, so questions from two windows take turns: the second waits, still marked as working, until the first answer is in.
- The composer selectors are pinned to LibreChat's `#prompt-textarea` and assistant turn.
  A LibreChat upgrade that renames them breaks injection. The panel reports
  `composer-not-found` rather than failing quietly.
- Asking always shows a preview first. Send question submits. The answer is what the panel is for. New chat lives in Settings.
- ServiceNow Agent Workspace (the Polaris UI) does not expose the classic form fields.
  The panel says so and falls back to the visible text. Classic `incident.do` is the path
  that reads number, caller, description, and the activity stream.
- Pages Chrome does not let extensions script — `chrome://`, the Web Store, the new tab
  page, PDFs in the built-in viewer — cannot be read.
- Extra context (selection, clipboard, links, picked elements), question drafts, note
  drafts, and answer history live in session storage. Reloading the extension clears
  them. Asking does not.
- Pick reads the element under the pointer. It does not enter a shadow root, so Agent
  Workspace fields still fall back to the visible text of the block you click.
- To Menu and To Recipes need the TerrierChat Menu app to have launched once on this Mac,
  so the native host is registered. The extension id stays pinned. This version does
  not change it, so a site you already allowed stays allowed.
- Ticket actions come from CTS Recipes. Open that app once after this update so it
  writes `browser-actions.json`. The host serves that file even when CTS Recipes is
  not running. Until the file exists, the panel keeps the built-in copies and says so.
  Reply closes as `{{CTS_ANALYST_NAME}}` until your Profile name is filled in.
- A recipe runs from the inbox only when that recipe has `"inbox": true` and its input
  contract matches the handoff. A plain answer is `terriergpt-answer`. A fenced contract
  in the answer is passed through.
