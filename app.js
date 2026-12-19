import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth, setPersistence, browserLocalPersistence, browserSessionPersistence,
  onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  getDatabase, ref, onValue, push, set, update, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js';
import { firebaseConfig, adminUid } from './config.js';

const $ = id => document.getElementById(id);
const admin = new URLSearchParams(location.search).get('admin') === '1';
let auth, db, uid, activeChat, unsubscribe, connected = false, sending = false;
let notificationRegistration;
async function registerOwnerApp() {
  if (admin && 'serviceWorker' in navigator) {
    try { notificationRegistration = await navigator.serviceWorker.register('./owner-sw.js'); } catch (error) { console.warn('App registration:', error); }
  }
}
async function showOwnerNotification(test = false) {
  const title = test ? 'Meet Hamid — Test notification' : 'Meet Hamid — New message';
  const body = test ? 'Inbox notifications are enabled.' : 'A visitor sent a message.';
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const registration = notificationRegistration || await navigator.serviceWorker?.getRegistration();
    if (registration?.active) {
      await registration.showNotification(title, {body, icon:'./owner-icon-192.svg', tag:'meet-hamid-inbox', data:{url:'./?admin=1'}});
    } else { new Notification(title, {body}); }
    return true;
  } catch (error) { console.warn('Notification:', error); return false; }
}
async function notifyOwner() { if (document.hidden) await showOwnerNotification(); }
let chats = {}, received = new Set(), unread = new Map(), initialized = false;
let visitorName = '', visitorLoaded = false;
const readStorageKey = 'meet-hamid-owner-read-v1';
let readMarkers = {};
try { readMarkers = JSON.parse(localStorage.getItem(readStorageKey) || '{}') || {}; } catch {}
const privacy = 'Messages are stored online and are visible to you and the inbox owner. Avoid sharing sensitive information.';
const sorted = value => Object.entries(value || {}).sort((a, b) =>
  (a[1].createdAt || 0) - (b[1].createdAt || 0) || a[0].localeCompare(b[0]));
const shortId = id => id.slice(0, 8);
function info(message, issue = false) {
  $('info').textContent = message;
  $('info').classList.toggle('issue', issue);
}
function fail(error) {
  $('setup').hidden = false;
  $('setup').textContent = error instanceof Error ? error.message : String(error);
}
function syncSend() {
  $('send').disabled = !connected || !activeChat || sending || (!admin && !visitorLoaded);
  $('message').disabled = !activeChat;
}
function empty(text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  $('messages').replaceChildren(p);
}
function renderMessages(messages) {
  const items = sorted(messages);
  if (!items.length) {
    empty(admin ? 'No messages yet.' : 'Start a conversation by sending a message.');
    return;
  }
  const area = $('messages');
  const fragment = document.createDocumentFragment();
  for (const [, message] of items) {
    const bubble = document.createElement('div');
    bubble.className = 'bubble' + (message.sender === (admin ? 'admin' : 'visitor') ? ' mine' : '');
    const body = document.createElement('p');
    body.textContent = message.text;
    const time = document.createElement('time');
    time.className = 'time';
    const date = new Date(message.createdAt);
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    bubble.append(body, time);
    fragment.append(bubble);
  }
  area.replaceChildren(fragment);
  area.scrollTop = area.scrollHeight;
}
function lastMessage(chat) {
  return sorted(chat?.messages).at(-1)?.[1];
}
function displayName(id) { return chats[id]?.name || 'Visitor ' + shortId(id); }
function markRead(id) {
  const newest = sorted(chats[id]?.messages).at(-1);
  if (newest) readMarkers[id] = newest[0];
  try { localStorage.setItem(readStorageKey, JSON.stringify(readMarkers)); } catch {}
  unread.delete(id);
}
function refreshUnread() {
  unread.clear();
  for (const [id, chat] of Object.entries(chats)) {
    const entries = sorted(chat.messages);
    const marker = entries.findIndex(([key]) => key === readMarkers[id]);
    const lastReply = entries.findLastIndex(([, msg]) => msg.sender === 'admin');
    const count = entries.slice(Math.max(marker, lastReply) + 1).filter(([, msg]) => msg.sender === 'visitor').length;
    if (count) unread.set(id, count);
  }
}
function selectChat(id) {
  if (activeChat !== id) $('message').value = '';
  activeChat = id;
  markRead(id);
  $('workspace').classList.add('chat-open');
  $('chatTitle').textContent = displayName(id);
  $('chatHint').textContent = 'Chat ' + shortId(id) + ' · Visitor-provided name';
  renderMessages(chats[id]?.messages);
  renderList();
  syncSend();
}
function renderList() {
  const count = [...unread.values()].reduce((sum, n) => sum + n, 0);
  document.title = (count ? '(' + count + ') ' : '') + 'Meet Hamid — Inbox';
  $('inboxCount').textContent = count ? String(count) : '';
  $('inboxCount').hidden = !count;
  if (navigator.setAppBadge && count) navigator.setAppBadge(count).catch(()=>{});
  else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(()=>{});
  const list = $('conversations');
  list.replaceChildren();
  const ordered = Object.entries(chats).sort((a,b) =>
    (lastMessage(b[1])?.createdAt || 0) - (lastMessage(a[1])?.createdAt || 0));
  if (!ordered.length) {
    const p = document.createElement('p');
    p.className = 'listempty';
    p.textContent = 'New conversations will appear here.';
    list.append(p);
  }
  for (const [id, chat] of ordered) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'conversation' + (id === activeChat ? ' active' : '');
    const title = document.createElement('strong');
    title.textContent = displayName(id);
    const detail = document.createElement('span');
    detail.textContent = 'Chat ' + shortId(id) + (unread.has(id) ? ' · ' + unread.get(id) + ' unread' : '');
    if (unread.has(id)) button.classList.add('has-unread');
    const preview = document.createElement('span');
    preview.textContent = lastMessage(chat)?.text || 'No messages';
    button.append(title, preview, detail);
    button.onclick = () => selectChat(id);
    list.append(button);
  }
}
function receiveChats(snapshot) {
  chats = snapshot.val() || {};
  for (const [id, chat] of Object.entries(chats)) {
    for (const [key, message] of sorted(chat.messages)) {
      const identifier = id + '/' + key;
      if (initialized && !received.has(identifier) && message.sender === 'visitor') {
        void notifyOwner();
      }
      received.add(identifier);
    }
  }
  initialized = true;
  if (activeChat && !chats[activeChat]) { activeChat = null; $('workspace').classList.remove('chat-open'); }
  if (activeChat && !document.hidden) markRead(activeChat);
  refreshUnread();
  if (activeChat) { $('chatTitle').textContent = displayName(activeChat); renderMessages(chats[activeChat].messages); }
  else empty('Select a conversation to reply.');
  renderList();
  syncSend();
}
async function start() {
  if (!firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('PASTE') ||
      !firebaseConfig.databaseURL || firebaseConfig.databaseURL.includes('YOUR_') ||
      !adminUid || adminUid.startsWith('PASTE')) {
    throw new Error('Setup required: edit config.js and publish your Firebase database rules before opening this page.');
  }
  void registerOwnerApp();
  const app = initializeApp(firebaseConfig, admin ? 'connect-owner' : 'connect-visitor');
  auth = getAuth(app);
  db = getDatabase(app);
  await setPersistence(auth, admin ? browserSessionPersistence : browserLocalPersistence);
  onValue(ref(db, '.info/connected'), snapshot => {
    connected = snapshot.val() === true;
    $('status').textContent = connected ? 'Online' : 'Offline / connecting';
    syncSend();
  });
  onAuthStateChanged(auth, async user => {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    uid = user?.uid;
    if (admin) {
      $('subtitle').textContent = 'Owner inbox';
      $('sidebar').hidden = false;
      $('workspace').classList.add('owner');
      $('visitorNameField').hidden = true;
      if (!user || uid !== adminUid) {
        $('workspace').hidden = true;
        $('login').hidden = false;
        activeChat = null;
        $('workspace').classList.remove('chat-open');
        chats = {}; received.clear(); unread.clear(); initialized = false;
        if (user) {
          fail('This account is not the configured inbox owner.');
          await signOut(auth);
        }
        return;
      }
      $('setup').hidden = true;
      $('login').hidden = true;
      $('workspace').hidden = false;
      $('chatTitle').textContent = 'Your inbox';
      $('chatHint').textContent = 'Select a visitor to read their message and reply.';
      $('enableNotifications').hidden = typeof Notification === 'undefined';
      $('enableNotifications').textContent = typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'Test notifications' : 'Enable notifications';
      info('Notifications only work on supported browsers while this inbox is open.');
      unsubscribe = onValue(ref(db, 'chats'), receiveChats, fail);
    } else {
      if (!user) {
        try { await signInAnonymously(auth); } catch (error) { fail(error); }
        return;
      }
      if (!user.isAnonymous) { await signOut(auth); return; }
      activeChat = uid;
      $('workspace').hidden = false;
      $('chatHint').textContent = 'Chat ' + shortId(uid) + ' · Return in this same browser to receive replies.';
      info(privacy);
      visitorLoaded = false;
      unsubscribe = onValue(ref(db, 'chats/' + uid), snapshot => {
        const data = snapshot.val() || {};
        visitorName = typeof data.name === 'string' ? data.name : '';
        visitorLoaded = true;
        $('visitorNameField').hidden = !!visitorName;
        $('chatTitle').textContent = visitorName ? 'Hi, ' + visitorName : 'Say hello.';
        renderMessages(data.messages);
        syncSend();
      }, fail);
    }
    syncSend();
  }, fail);
}
$('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    $('setup').hidden = true;
    await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value);
    $('password').value = '';
  } catch (error) { fail(error); }
  finally { button.disabled = false; }
});
$('signOut').onclick = () => signOut(auth).catch(fail);
$('enableNotifications').onclick = async () => {
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission === 'granted') {
    $('enableNotifications').textContent = 'Test notifications';
    const ok = await showOwnerNotification(true);
    info(ok ? 'Test notification sent. Alerts work while the inbox is open.' : 'Could not display a notification on this device.', !ok);
  } else info('Notifications were not enabled.', true);
};
$('backToInbox').onclick = () => {
  activeChat = null;
  $('workspace').classList.remove('chat-open');
  $('message').value = '';
  $('chatTitle').textContent = 'Your inbox';
  $('chatHint').textContent = 'Select a visitor to read their message and reply.';
  empty('Select a conversation to reply.');
  renderList();
  syncSend();
};
document.addEventListener('visibilitychange', () => {
  if (admin && !document.hidden && activeChat) { markRead(activeChat); refreshUnread(); renderList(); }
});
$('messageForm').addEventListener('submit', async event => {
  event.preventDefault();
  const text = $('message').value.trim();
  if (!activeChat || !connected || sending || !text || text.length > 1000) return;
  const enteredName = $('visitorName').value.trim();
  if (!admin && !visitorName && (!enteredName || enteredName.length > 60)) {
    info('Enter your name or nickname (1–60 characters) before sending.', true);
    $('visitorName').focus();
    return;
  }
  sending = true;
  syncSend();
  const target = activeChat;
  const input = $('message');
  try {
    const messageRef = push(ref(db, 'chats/' + target + '/messages'));
    const message = {sender: admin ? 'admin' : 'visitor', text, createdAt: serverTimestamp()};
    if (!admin && !visitorName) {
      await update(ref(db, 'chats/' + target), {name: enteredName, ['messages/' + messageRef.key]: message});
    } else await set(messageRef, message);
    if (activeChat === target && input.value.trim() === text) input.value = '';
    info(admin ? 'Message sent.' : privacy);
  } catch (error) { info('Could not send: ' + error.message, true); }
  finally { sending = false; syncSend(); }
});
start().catch(fail);
