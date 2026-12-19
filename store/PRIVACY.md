# Privacy Policy — TerrierChat Companion

_Last updated: 19 December 2026_

## Summary

TerrierChat Companion has no server. It collects nothing, transmits nothing to its developer,
and contains no analytics, tracking, or advertising code. Asking TerrierChat stays in
your browser. Sending an answer to the menu-bar app, or a page read that app requests,
stays on this Mac.

## What the extension handles

**Page content you read.** When you ask about a page, the text needed for that question
(the ticket fields, or the visible article) is held in memory for the side panel. A selection,
clipboard item, or link you add is held in your browser's session storage. It is cleared when
you clear it, or when the browsing session ends. Asking does not delete it.

The panel also keeps, for this browsing session only, the question you were typing, any
edit to a Reply or Work note draft, and recent answers for the ticket or page in that
window. That history stays on this computer. It is cleared when the window or docked
tab closes, or when the browsing session ends. Dismissing an answer removes that saved
copy.

The prompt is written into the TerrierChat message box. It is not placed in the page URL, so
ticket text is not added to Chrome's history by this extension.

**Pick.** Choosing an element reads that element's text into the same session storage as a
selection. It leaves the page when you leave pick mode.

**The menu bar app, when you ask it to.** To Menu and To Recipes send the answer to a helper
the TerrierChat Menu app installed on this Mac. The helper writes a handoff file under
`~/Library/Application Support/TerrierGPTMenu/handoffs`. To Recipes also copies that file
into the inbox folder and opens CTS Recipes. When you capture the front tab from the menu
app, the app can ask this extension for the page text and the extension hands it back on
this Mac. The text is not sent to a server of this extension.

**The recipe catalog.** The panel asks that same helper for the labels and prompts
CTS Recipes wrote to `browser-actions.json` on this Mac. That list is prompts, not
the page you are reading. A copy is held in the browser's session storage until
the session ends. It is not sent to a server of this extension.

**A CTS site card, when one is on the page.** The helper can also hand the panel
a catalog you built on this Mac at
`~/Library/Application Support/TerrierGPTMenu/ask-cts/catalog.json`.
The panel keeps that catalog in session storage and may show a site chip.
The chip is off until you turn it on. Only then does that site's text go into
the TerrierChat question with the page. The catalog is not sent anywhere by
itself, and it is not in the extension.

**Your settings.** Which TerrierChat instance to use, whether to start a new conversation per
question, and the maximum page length. These are kept in Chrome's settings storage and sync
across your Chrome profile if you have Chrome Sync switched on. That syncing is Chrome's, not ours.

Favorite agents and the order or visibility of quick actions are kept in this browser's
local storage. They are not sent to a server of this extension.

## Where captured text goes

Into a TerrierChat tab in your browser, at the moment you ask. The extension writes the
prompt into the message box on `terriergpt.bu.edu` or `test.terriergpt-nonprod.bu.edu`.
The answer is read back from that tab into the side panel.

Into a handoff file on this Mac when you press To Menu or To Recipes, and back to the
TerrierChat Menu app when that app asks for the front tab.

Onto the ServiceNow ticket open in the tab, only when you press Post reply or Post work
note under that answer. Reply posts as a client comment, which ServiceNow emails to the
client, and the button asks a second time before it does. Work note posts as an internal
note. The extension uses the ServiceNow session already signed in on that tab. It does not
read or store the ServiceNow password, and it does not send the note to a server of this
extension.

Once the text is in TerrierChat, Boston University's own terms and privacy statement govern it:

- [BU Digital Privacy Statement](https://www.bu.edu/policies/digital-privacy-statement/)
- [BU Acceptable Use of Computing Services Policy](https://www.bu.edu/policies/acceptable-use-of-computing-services-policy)

## Site access

The extension is installed with access to the two TerrierChat sites only. It has no standing
access to any other website.

To read a page elsewhere, one of two things has to happen:

- You use a right-click menu item, a keyboard shortcut, or the extension icon. Chrome grants
  one-off access to that single tab for that single action. Nothing is stored or retained.
- You press a capture button in the side panel. Chrome does not extend one-off access to buttons
  inside an extension's own interface, so the extension asks for permission for that one site
  and tells you which. Sites you have allowed are listed under Settings, where you can revoke
  any of them at any time.

## Authentication

The extension never sees, stores, or handles your BU credentials. Signing in happens in the
TerrierChat tab, with BU Login, exactly as it does without the extension.

## Children

The extension is intended for Boston University faculty, staff, and students, and is not
directed at children under 13.

## Changes

Material changes to this policy will be published with a new version of the extension and the
date above updated.

## Contact

<!-- Add the published contact address before submitting; it must match the one on the store
     listing. -->
