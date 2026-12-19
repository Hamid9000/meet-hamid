# Meet Hamid

A personal, two-way messaging web application. Visitors can send messages without signing up, and the inbox owner can reply privately. Built with HTML, CSS, JavaScript, GitHub Pages, and Firebase Realtime Database.

## Quick links

| Link | Purpose |
| --- | --- |
| [Visitor Chat — heyHamid](https://tinyurl.com/heyHamid) | Share this short link with visitors. |
| [Visitor Chat — direct link](https://hamid9000.github.io/meet-hamid/) | Open the chat directly. |
| [Owner Inbox](https://hamid9000.github.io/meet-hamid/?admin=1) | Owner login, incoming messages, and replies. Requires the configured Firebase admin account. |

## How to use

### For visitors

1. Open the visitor link.
2. Tap a quick greeting or type a message and tap **Send**. No name is required.
3. After your first message, optionally enter a name or skip. If skipped, use Add name later.
4. Return using the same browser and device to read replies and continue the same conversation.

No visitor account registration is required. Your browser automatically gets an anonymous Firebase identity, which keeps your conversation separate from everyone else's.

### For the owner

1. Open the **Owner Inbox** link.
2. Sign in using the email and password of your configured Firebase admin account. Leave **Keep me signed in on this device** selected to retain the authenticated session after closing the browser; deselect it on shared devices. Sign out to end the session. The app does not store your password.
3. Select a visitor's conversation to read messages.
4. Type a reply and tap **Send**.
5. On any device, open the chat menu (⋮), then tap **Inbox** to return to the full conversation list.

Each visitor has a unique chat ID. Unnamed visitors appear as Stranger; the short random ID is visible only to the owner. After the first reply, the owner can optionally save a private nickname. Rename or remove the nickname anytime. Owner nicknames are stored separately in Supabase and visible only to the authenticated owner. Matching nicknames do not merge conversations. Unread messages are highlighted in the inbox.

### Install the inbox on Android

1. Open the Owner Inbox URL in Chrome on your phone.
2. Tap the three-dot menu.
3. Choose **Install app** or **Add to Home screen**, then confirm.
4. Open the **Hamid Inbox** icon from your home screen.

The inbox is a Progressive Web App (PWA), not a native APK. No Play Store installation is required. Installation options depend on the browser and device.

### Notifications

1. Sign in to the owner inbox.
2. Open ☰ → Settings → Notifications & sound, enable browser notifications and allow notifications in the browser.
3. Tap **Test notification & sound** to check whether a device notification appears.
4. Keep the owner inbox open and connected for incoming message alerts.

**Important:** Notifications currently require the inbox to be running. They may be delayed or unavailable if the browser or mobile OS suspends it. Closed-app web push is not implemented. The optional [Telegram notification bridge](telegram/README.md) uses a private Apps Script project to send periodic notifications.

## Chat features

- Switch between Light, Dark and System themes and five local chat wallpapers using the Settings button.
- Use the searchable, categorized emoji picker to insert emoji. Use the paperclip attachment menu to choose documents, photos/GIFs, camera, audio files or HTTPS links, including direct GIF links from supported Giphy/Tenor hosts. The recipient chooses whether to load a GIF; external media requests go to that provider.
- Search a conversation using the search button; the owner can search the Inbox by visitor name, ID or last message.
- Use a message's action menu to copy it, or delete a message you sent.
- The owner can block or unblock a conversation. Blocking prevents that anonymous chat ID from sending new messages, not a person from creating another identity.
- A visitor can start a new chat from Settings. Confirm carefully: the old anonymous identity becomes inaccessible from that browser, and the original messages remain with the owner.
- Tap the paperclip to upload photos, GIFs, PDFs, TXT, DOCX, XLSX, PPTX and supported audio. Hold the microphone to record up to 45 seconds and release to send. The recipient can open or download the attachment. Maximum 5 MiB per file, 20 MiB per conversation, 200 MiB across the project, and 5 uploads per minute per conversation. Existing HTTPS links still work.

## Project files

| File | Purpose |
| --- | --- |
| `index.html` | Visitor interface and owner inbox |
| `style.css` | Responsive layout and design |
| `app.js` | Authentication, chat, owner inbox, unread status and notifications |
| `config.js` | Firebase public web app configuration and configured owner ID |
| `owner.webmanifest` | Installable owner PWA settings |
| `owner-sw.js` | Service worker and notification-click handling |
| `owner-icon-192.svg`, `owner-icon-512.svg` | App icons |

Firebase database rules are configured separately in the Firebase project. They restrict access to each visitor's own chat and allow the configured owner to read and reply to conversations.

## Privacy and limits

- The inbox owner can read visitors' messages; the service is not end-to-end encrypted.
- A visitor's displayed name is self-entered, not a verified identity.
- Clearing browser data, switching browser profiles or changing devices can create a new visitor identity. Conversation recovery is not available.
- Never commit passwords, service account keys, Telegram bot tokens or other secrets to this public repository.
- GitHub Pages and Firebase are used within their free-plan limits; usage must be monitored.
- Advanced spam prevention and a full production security audit are not included.

## Private attachment storage

Supabase project `meet-hamid-media` (Mumbai) stores files in a private bucket. The `chat-media` Edge Function verifies existing Firebase sessions and chat ownership; files are not publicly listed. Open/download links expire after 120 seconds and should not be shared. Attachments are not end-to-end encrypted or virus-scanned. Only open files from people you trust. Deleting your attachment message attempts to remove the corresponding file; failed cleanup may leave an orphan file requiring owner cleanup. Free-tier limits and inactive project pausing can affect availability. Existing Firebase messages and Telegram alerts are unchanged.

Backend source: `supabase/functions/chat-media/index.ts`. Database provisioning SQL: `supabase/media-schema.sql` (already applied; do not rerun on this project). No service-role key or private credentials belong in this public repository.

## Deployment

The website is published from the `main` branch using GitHub Pages. Changes committed to the website files are deployed automatically once the Pages build completes. The existing visitor short link does not need to change when the website is updated.

### Shared chat settings
Both participants see the same title (default Stranger) and shared profile photo. Tap Rename or the chat avatar to change them. Existing private owner nicknames are kept separately and not automatically exposed. Changes, typing and read receipts sync periodically while the app is visible. One tick means sent; two blue ticks indicate the other side reported the message seen. Changing/removing a photo does not automatically remove the old private upload. App name/settings appear in the sidebar and chat settings menu.

### Visitor slide menu, alerts and privacy
Both visitors and the owner can open the slide menu (☰) from the chat header or owner inbox rail to see Meet Hamid, Settings, Notifications & sound, Clear chat history, PIN lock and About. The owner menu additionally offers Sign out. Clear history requires a selected chat. Browser notifications and custom Chime / Soft ping / Silent sounds require an open connected page; device permission and autoplay restrictions apply. The visitor must opt in.

Clear chat history hides messages already received in this browser for the selected conversation, without deleting cloud messages or attachments or the other participant's copy. Clearing site storage removes this local preference. Use individual sent-message Delete for supported permanent message deletion.

Visitor and owner PIN lock (separate PINs per role and browser) hides the app screen when leaving the tab, on reload and via Lock now. A salted PBKDF2 PIN verifier is stored locally; no PIN is uploaded or committed. It is not encryption or a replacement for authentication, can be bypassed by someone who controls browser storage/developer tools, and does not protect data already downloaded. Keep the PIN safe: there is no recovery without resetting browser data (which may lose anonymous conversation access).

### Sound and wallpaper choices
Both roles can choose 10 original short synthesized notification tones (five classic and five romantic/couple), or Silent. Use Listen to sound for a preview. Wallpaper settings offer the original five and 10 new classic/romantic abstract wallpapers with a preview. Preferences are stored locally; no external music files or paid services are needed.

### Per-conversation preferences
Tap ⚙ in a selected chat header to set its own wallpaper and incoming notification tone, preview each and reset to the app defaults. Settings are independent per conversation, role and browser; the other participant is not affected. Global Notifications On/Off remains the master switch, including for custom tones. Custom sound is selected using the ID of the actual incoming conversation, including when a different chat is open.

### Main and conversation menus
The main slide menu (☰) contains Settings, About, and Sign out for the authenticated owner. Global notification and wallpaper defaults, PIN and Lock now are inside Settings. Each conversation has its own ⋮ menu containing Inbox (owner), Rename, Block/Unblock, Clear chat history, Chat settings, Wallpaper settings and Sound settings. The owner block uses Firebase rules; visitor Block replies is a local browser preference that suppresses new replies and alerts and disables sending while enabled. It does not stop the owner writing to the cloud. Unblocking may reveal hidden messages. Visitor identities do not have an owner inbox or sign-out account action.

### Simplified voice recording and theme
Theme is directly available in the main menu. Hold the microphone button to record and release to send a voice message. Slide left while holding or use Cancel/Escape to discard; recordings stop at 45 seconds. On keyboard or assistive activation, activate the mic once to record and again to send. Microphone permission is required; if released before permission is granted, hold again. Audio file attachments remain available via the attachment menu; the duplicate recording dialog is removed.

The header now has a left ☰ app menu and right ☰ conversation menu. Search messages, Rename, Wallpaper, Sound, Clear history, Block/Unblock and owner Inbox are grouped in the conversation menu; the duplicate combined Chat settings action is removed.

Current navigation: the left ☰ menu includes Inbox when the signed-in owner is viewing a chat. The right ⋮ menu has only conversation actions, with no visible menu title. Visitor and owner use the same icons.

Settings now opens only the PIN lock screen for both roles (including set/change/remove PIN and Lock now). Theme stays in the app menu. Wallpaper and sound are configured in each chat; the browser notification enable toggle is in Sound settings. The Start new chat control and duplicate global settings panels were removed from the UI. Existing messages and saved preferences are not deleted.

Owner Settings also offers Logout; visitor Settings has PIN controls only. The owner's main menu Sign out remains available.
