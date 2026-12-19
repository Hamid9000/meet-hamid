# Telegram notification setup (optional)

This is a no-cost, scheduled notification bridge for small personal use. It uses a private Google Apps Script project running as your Firebase project owner's Google account. No website is deployed from Apps Script. The Firebase database stays locked and the bot token stays private. Telegram receives the visitor's self-entered nickname, chat ID abbreviation and message count, **not message text**.

1. Create your own bot via Telegram @BotFather and send it /start in a private chat.
2. Open https://script.google.com/ and create a New project while logged in as the Google account that owns the Firebase meet-hamid project.
3. Copy the contents of Code.gs from this folder to the script editor.
4. In Project Settings, enable "Show appsscript.json manifest file in editor". Replace the manifest with the contents of appsscript.json from this folder.
5. In Project Settings > Script Properties, add TELEGRAM_BOT_TOKEN with the token from BotFather. Keep the script private.
6. Save, choose findPrivateChats from the function dropdown, and Run. Review Google scopes and grant consent if you agree. Use the execution log to identify YOUR private Telegram chat (check the username or first name).
7. Add a second Script Property TELEGRAM_CHAT_ID with that numeric chat ID. Optional POLL_MINUTES = 1, 5, 10, 15 or 30 (default 5).
8. Run installNotifications once. It verifies the private chat and Firebase access, ignores existing history, sends a test message to your Telegram bot and creates a scheduled trigger.
9. Send a new website visitor message and wait for the next trigger. Open the inbox from the notification to reply.

There is no requirement to share the bot token, Firebase admin password, or Google password with anyone. A leaked token should be revoked/rotated using BotFather. The script uses its authorized Google OAuth token for Firebase REST reads. Its own Google account must have access to the project. If OAuth is blocked or the database returns HTTP 401/403, check the account and scope configuration; don't make Firebase public.

Notifications are periodic, not instant. Apps Script execution, Firebase downloads and Telegram usage are subject to free quotas and scheduling delays. The polling approach fetches the whole inbox, so use a longer interval as chats grow; keep the number of messages small or adopt a queue-backed notification service. Running installNotifications again resets the checkpoint and skips all existing messages. Repeated delivery is possible if Telegram accepts a send but the script fails before storing the checkpoint. Run removeNotifications to stop the scheduled trigger. This bridge is notification-only; reply through the private website inbox. It has not been tested with your actual bot yet.
