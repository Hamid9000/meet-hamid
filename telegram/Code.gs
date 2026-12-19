// Meet Hamid → Telegram. Run from a PRIVATE Google Apps Script project.
// Do not put a real bot token in source code or this public repository.
const DATABASE_URL = 'https://meet-hamid-default-rtdb.asia-southeast1.firebasedatabase.app';
const INBOX_URL = 'https://hamid9000.github.io/meet-hamid/?admin=1';

function property_(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) throw new Error('Missing Script Property: ' + name);
  return value.trim();
}

function telegram_(method, body) {
  const token = property_('TELEGRAM_BOT_TOKEN');
  if (!/^\d+:[\w-]+$/.test(token)) throw new Error('Invalid bot token format.');
  let response;
  try {
    response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(body || {}),
      muteHttpExceptions: true
    });
  } catch (error) {
    throw new Error('Telegram request failed. Check connectivity and bot settings.');
  }
  const data = JSON.parse(response.getContentText());
  if (response.getResponseCode() !== 200 || !data.ok) {
    throw new Error('Telegram ' + method + ' failed (HTTP ' + response.getResponseCode() + ').');
  }
  return data.result;
}

// Send /start to your bot in a private chat first.
// This function logs chat IDs so YOU can identify your account.
function findPrivateChats() {
  const updates = telegram_('getUpdates', {limit: 100, allowed_updates: ['message']});
  const chats = {};
  updates.forEach(update => {
    const chat = update.message && update.message.chat;
    if (chat && chat.type === 'private') {
      chats[String(chat.id)] = {id: String(chat.id), username: chat.username || '', firstName: chat.first_name || ''};
    }
  });
  console.log(JSON.stringify(Object.values(chats)));
  if (!Object.keys(chats).length) console.log('No private chats found. Send /start to your bot and try again.');
}

function getChats_() {
  const response = UrlFetchApp.fetch(DATABASE_URL + '/chats.json', {
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) {
    throw new Error('Firebase read failed (HTTP ' + response.getResponseCode() + '). Confirm the script uses the Firebase owner Google account and required OAuth scopes.');
  }
  return JSON.parse(response.getContentText()) || {};
}

function sendAlert_(text, includeInbox) {
  const id = property_('TELEGRAM_CHAT_ID');
  if (!/^\d+$/.test(id)) throw new Error('Use the numeric ID of your private Telegram chat.');
  const payload = {chat_id: id, text: text};
  if (includeInbox) {
    payload.reply_markup = {inline_keyboard: [[{text: 'Open private inbox', url: INBOX_URL}]]};
  }
  telegram_('sendMessage', payload);
}

// Run once after adding token and your verified private chat ID.
// Only future messages are notified. Old messages stay in Firebase.
function installNotifications() {
  const chat = telegram_('getChat', {chat_id: property_('TELEGRAM_CHAT_ID')});
  if (chat.type !== 'private') throw new Error('Choose your own private bot chat, not a group.');
  const chats = getChats_();
  const now = Date.now();
  const maxExisting = Object.values(chats).reduce((max, c) => Object.values(c.messages || {}).reduce((m, msg) => Math.max(m, Number(msg.createdAt) || 0), max), now);
  const props = PropertiesService.getScriptProperties();
  const interval = Number(props.getProperty('POLL_MINUTES') || 5);
  if (![1, 5, 10, 15, 30].includes(interval)) throw new Error('POLL_MINUTES must be 1, 5, 10, 15 or 30.');
  props.setProperties({CHECKPOINT_MS: String(maxExisting), CHECKPOINT_IDS: '[]'});
  sendAlert_('Meet Hamid notifications enabled. New visitor messages will be checked approximately every ' + interval + ' minute(s).', true);
  removeNotifications();
  ScriptApp.newTrigger('pollMessages').timeBased().everyMinutes(interval).create();
}

function pollMessages() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const saved = props.getProperty('CHECKPOINT_MS');
    if (!saved) throw new Error('Run installNotifications first.');
    const checkpoint = Number(saved);
    const seen = new Set(JSON.parse(props.getProperty('CHECKPOINT_IDS') || '[]'));
    const chats = getChats_();
    const incoming = [];
    Object.entries(chats).forEach(([uid, chat]) => {
      Object.entries(chat.messages || {}).forEach(([key, msg]) => {
        const time = Number(msg.createdAt);
        const id = uid + '/' + key;
        if (msg.sender === 'visitor' && Number.isFinite(time) && (time > checkpoint || (time === checkpoint && !seen.has(id)))) {
          incoming.push({id, time, uid, name: String(chat.name || 'Visitor').replace(/[\r\n]/g, ' ').slice(0, 60)});
        }
      });
    });
    if (!incoming.length) return;
    incoming.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
    const names = [...new Set(incoming.map(item => item.name + ' (' + item.uid.slice(0, 8) + ')'))];
    let text = 'Meet Hamid — ' + incoming.length + ' new message' + (incoming.length === 1 ? '' : 's') + '\nFrom: ' + names.slice(0, 8).join(', ');
    if (names.length > 8) text += ' and ' + (names.length - 8) + ' more';
    // Message bodies stay in Firebase. Telegram receives a summary and inbox link only.
    sendAlert_(text, true);
    const newest = incoming[incoming.length - 1].time;
    const atBoundary = incoming.filter(item => item.time === newest).map(item => item.id);
    const nextIds = newest === checkpoint ? [...new Set([...seen, ...atBoundary])] : atBoundary;
    props.setProperties({CHECKPOINT_MS: String(newest), CHECKPOINT_IDS: JSON.stringify(nextIds.slice(-100))});
  } finally {
    lock.releaseLock();
  }
}

function removeNotifications() {
  ScriptApp.getProjectTriggers().filter(trigger => trigger.getHandlerFunction() === 'pollMessages')
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
}
