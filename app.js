import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth, setPersistence, browserLocalPersistence, browserSessionPersistence,
  onAuthStateChanged, signInAnonymously, signInWithEmailAndPassword, signOut
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  getDatabase, ref, onValue, push, set, serverTimestamp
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
async function notifyOwner() {
  if (!document.hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    if (notificationRegistration?.active) {
      await notificationRegistration.showNotification('Meet Hamid — New message', {body:'A visitor sent a message.', icon:'./owner-icon-192.svg', tag:'meet-hamid-inbox', data:{url:'./?admin=1'}});
    } else { new Notification('Meet Hamid — New message', {body:'A visitor sent a message.'}); }
  } catch (error) { console.warn('Notification:', error); }
}
let chats = {}, received = new Set(), unread = new Set(), initialized = false;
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
  $('send').disabled = !connected || !activeChat || sending;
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
function selectChat(id) {
  if (activeChat !== id) $('message').value = '';
  activeChat = id;
  unread.delete(id);
  $('chatTitle').textContent = 'Chat ' + shortId(id);
  $('chatHint').textContent = 'Reply to this visitor.';
  renderMessages(chats[id]?.messages);
  renderList();
  syncSend();
}
function renderList() {
  document.title = (unread.size ? '(' + unread.size + ') ' : '') + 'Meet Hamid — Inbox';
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
    title.textContent = 'Visitor ' + shortId(id) + (unread.has(id) ? ' • New' : '');
    const preview = document.createElement('span');
    preview.textContent = lastMessage(chat)?.text || 'No messages';
    button.append(title, preview);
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
        if (id !== activeChat || document.hidden) unread.add(id);
        void notifyOwner();
      }
      received.add(identifier);
    }
  }
  initialized = true;
  if (activeChat && !chats[activeChat]) activeChat = null;
  if (activeChat) renderMessages(chats[activeChat].messages);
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
      if (!user || uid !== adminUid) {
        $('workspace').hidden = true;
        $('login').hidden = false;
        activeChat = null;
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
      $('enableNotifications').hidden = typeof Notification === 'undefined' || Notification.permission === 'granted';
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
      unsubscribe = onValue(ref(db, 'chats/' + uid + '/messages'),
        snapshot => renderMessages(snapshot.val()), fail);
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
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    $('enableNotifications').hidden = true;
    info('Notifications enabled while this inbox is open.');
  } else info('Notifications were not enabled.', true);
};
$('messageForm').addEventListener('submit', async event => {
  event.preventDefault();
  const text = $('message').value.trim();
  if (!activeChat || !connected || sending || !text || text.length > 1000) return;
  sending = true;
  syncSend();
  const target = activeChat;
  const input = $('message');
  try {
    await set(push(ref(db, 'chats/' + target + '/messages')), {
      sender: admin ? 'admin' : 'visitor',
      text,
      createdAt: serverTimestamp()
    });
    if (activeChat === target && input.value.trim() === text) input.value = '';
    info(admin ? 'Message sent.' : privacy);
  } catch (error) { info('Could not send: ' + error.message, true); }
  finally { sending = false; syncSend(); }
});
start().catch(fail);
