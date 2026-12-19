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
let visitorName = '', visitorLoaded = false, visitorBlocked = false;
let currentMessages = {}, chatQuery = '', inboxQuery = '';
const emojis = ['😀','😊','😂','🥰','😍','😎','🤔','😅','😢','😭','😴','😮','😬','🙃','😉','🤗','👍','👎','👏','🙏','🤝','👋','❤️','💙','💕','💖','🔥','✨','🎉','🎂','💐','🌹','🌸','🌙','☀️','✅','💯','🙌','🥳','😇','💬','🫶','🫂','🤍','☕','🎵','📸','🎁'];
const settingsKey = 'meet-hamid-appearance-v1';
let appearance = {theme:'system',wallpaper:'mint'};
try { appearance = {...appearance,...JSON.parse(localStorage.getItem(settingsKey)||'{}')}; } catch {}
const prefersDark = matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  const theme = ['system','light','dark'].includes(appearance.theme) ? appearance.theme : 'system';
  const wallpaper = ['mint','ocean','sand','rose','plain'].includes(appearance.wallpaper) ? appearance.wallpaper : 'mint';
  document.documentElement.dataset.theme = theme === 'system' ? (prefersDark.matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.wallpaper = wallpaper;
  $('themeSelect').value = theme;
  $('wallpaperSelect').value = wallpaper;
}
function saveAppearance() { try { localStorage.setItem(settingsKey,JSON.stringify(appearance)); } catch {} applyAppearance(); }
applyAppearance();
prefersDark.addEventListener?.('change',applyAppearance);
function safeLink(text) { try { const url=new URL(text.trim()); return url.protocol==='https:' && !url.username && !url.password ? url : null; } catch { return null; } }
function isGif(url) { return !!url && (/^media\d*\.giphy\.com$/.test(url.hostname) || url.hostname==='i.giphy.com' || url.hostname==='media.tenor.com') && /\.gif$/i.test(url.pathname); }
function resetSearch() { chatQuery=''; $('chatSearch').value=''; $('chatSearchBox').hidden=true; $('emojiPanel').hidden=true; }
const readStorageKey = 'meet-hamid-owner-read-v1';
let readMarkers = {};
try { readMarkers = JSON.parse(localStorage.getItem(readStorageKey) || '{}') || {}; } catch {}
const privacy = 'Messages are visible to you and the owner. Return in the same browser for replies.';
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
  const disabled = !activeChat || (!admin && (visitorBlocked || !visitorLoaded));
  $('send').disabled = !connected || disabled || sending;
  $('message').disabled = disabled;
  $('emojiOpen').disabled = disabled;
  $('gifOpen').disabled = disabled;
  $('searchOpen').disabled = !activeChat;
  $('newChat').hidden = admin;
  $('blockChat').hidden = !admin || !activeChat;
  if (admin && activeChat) $('blockChat').textContent = chats[activeChat]?.blocked === true ? 'Unblock' : 'Block';
}
function empty(text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  $('messages').replaceChildren(p);
}
function renderMessages(messages) {
  currentMessages = messages || {};
  const all = sorted(currentMessages);
  const items = chatQuery ? all.filter(([,m]) => String(m.text || '').toLowerCase().includes(chatQuery)) : all;
  if (!items.length) {
    empty(chatQuery ? 'No matching messages.' : (admin ? 'No messages yet.' : 'Start a conversation by sending a message.'));
    return;
  }
  const area = $('messages');
  const fragment = document.createDocumentFragment();
  for (const [messageId, message] of items) {
    const bubble = document.createElement('div');
    bubble.className = 'bubble' + (message.sender === (admin ? 'admin' : 'visitor') ? ' mine' : '');
    const body = document.createElement('p');
    const url = safeLink(message.text);
    if (url) {
      const link = document.createElement('a');
      link.href = url.href; link.target='_blank'; link.rel='noopener noreferrer';
      link.textContent = isGif(url) ? 'GIF link' : url.hostname + ' ↗';
      body.append(link);
      if (isGif(url)) {
        const load = document.createElement('button'); load.type='button'; load.className='secondary load-gif'; load.textContent='View GIF';
        load.onclick=()=>{const img=document.createElement('img');img.className='shared-gif';img.alt='Shared GIF';img.referrerPolicy='no-referrer';img.loading='lazy';img.src=url.href;img.onerror=()=>{img.replaceWith(link);};load.replaceWith(img);};
        body.append(load);
      }
    } else body.textContent = message.text;
    const time = document.createElement('time');
    time.className = 'time';
    const date = new Date(message.createdAt);
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    const meta=document.createElement('div');meta.className='message-meta';
    const more=document.createElement('button');more.className='message-more';more.type='button';more.textContent='⋯';more.setAttribute('aria-label','Message actions');
    const menu=document.createElement('div');menu.className='message-actions';menu.hidden=true;
    more.onclick=()=>{menu.hidden=!menu.hidden;};
    const copy=document.createElement('button');copy.type='button';copy.textContent='Copy';
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(message.text);info('Copied.');}catch{info('Could not copy. Select the message manually.',true);}menu.hidden=true;};
    menu.append(copy);
    if (message.sender===(admin?'admin':'visitor')) {
      const del=document.createElement('button');del.type='button';del.textContent='Delete';del.className='danger-action';
      del.onclick=async()=>{if(!confirm('Delete this message from the conversation? This cannot be undone.'))return;
        try{await set(ref(db,'chats/'+activeChat+'/messages/'+messageId),null);info('Message deleted.');}catch(error){info('Could not delete message: '+error.message,true);}
      };
      menu.append(del);
    }
    meta.append(time,more);
    bubble.append(body,meta,menu);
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
  if (newest) readMarkers[id] = {key:newest[0],time:newest[1].createdAt || 0};
  try { localStorage.setItem(readStorageKey, JSON.stringify(readMarkers)); } catch {}
  unread.delete(id);
}
function refreshUnread() {
  unread.clear();
  for (const [id, chat] of Object.entries(chats)) {
    const entries = sorted(chat.messages);
    const saved = readMarkers[id];
    let marker = entries.findIndex(([key]) => key === (typeof saved === 'string' ? saved : saved?.key));
    if (marker < 0 && saved && typeof saved === 'object') marker = entries.findLastIndex(([key,msg]) => msg.createdAt < saved.time || (msg.createdAt === saved.time && key.localeCompare(saved.key) <= 0));
    const lastReply = entries.findLastIndex(([, msg]) => msg.sender === 'admin');
    const count = entries.slice(Math.max(marker, lastReply) + 1).filter(([, msg]) => msg.sender === 'visitor').length;
    if (count) unread.set(id, count);
  }
}
function selectChat(id) {
  if (activeChat !== id) { $('message').value = ''; resetSearch(); }
  activeChat = id;
  markRead(id);
  $('workspace').classList.add('chat-open');
  $('chatTitle').textContent = displayName(id);
  $('chatHint').hidden = true;
  $('chatHint').textContent = '';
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
  const ordered = Object.entries(chats).filter(([id,chat]) => !inboxQuery || (displayName(id)+' '+id+' '+(lastMessage(chat)?.text||'')).toLowerCase().includes(inboxQuery)).sort((a,b) =>
    (lastMessage(b[1])?.createdAt || 0) - (lastMessage(a[1])?.createdAt || 0));
  if (!ordered.length) {
    const p = document.createElement('p');
    p.className = 'listempty';
    p.textContent = inboxQuery ? 'No matching conversations.' : 'New conversations will appear here.';
    list.append(p);
  }
  for (const [id, chat] of ordered) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'conversation' + (id === activeChat ? ' active' : '');
    const title = document.createElement('strong');
    title.textContent = displayName(id);
    const detail = document.createElement('span');
    detail.textContent = 'Chat ' + shortId(id) + (unread.has(id) ? ' · ' + unread.get(id) + ' unread' : '') + (chat.blocked === true ? ' · Blocked' : '');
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
      $('chatHint').hidden = false;
      $('chatHint').textContent = 'Select a conversation.';
      $('enableNotifications').hidden = typeof Notification === 'undefined';
      $('enableNotifications').textContent = typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'Test notifications' : 'Enable notifications';
      info('Notifications only work on supported browsers while this inbox is open.');
      unsubscribe = onValue(ref(db, 'chats'), receiveChats, fail);
    } else {
      if (!user) {
        activeChat=null;visitorLoaded=false;visitorName='';visitorBlocked=false;syncSend();
        try { await signInAnonymously(auth); } catch (error) { fail(error); }
        return;
      }
      if (!user.isAnonymous) { await signOut(auth); return; }
      activeChat = uid;
      $('workspace').hidden = false;
      $('chatHint').hidden = true;
      $('chatHint').textContent = '';
      info(privacy);
      visitorLoaded = false;
      unsubscribe = onValue(ref(db, 'chats/' + uid), snapshot => {
        const data = snapshot.val() || {};
        visitorName = typeof data.name === 'string' ? data.name : '';
        visitorBlocked = data.blocked === true;
        if (visitorBlocked) info('This chat is blocked by the owner.',true); else info(privacy);
        visitorLoaded = true;
        $('visitorNameField').hidden = !!visitorName;
        $('chatTitle').textContent = visitorName || 'Your name';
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
  resetSearch();
  $('workspace').classList.remove('chat-open');
  $('message').value = '';
  $('chatTitle').textContent = 'Your inbox';
  $('chatHint').hidden = false;
      $('chatHint').textContent = 'Select a conversation.';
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
  if (!activeChat || !connected || sending || (!admin && visitorBlocked) || !text || text.length > 1000) return;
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
$('settingsOpen').onclick=()=>{$('newChat').hidden=admin;$('settingsDialog').showModal();};
$('settingsClose').onclick=()=>$('settingsDialog').close();
$('themeSelect').onchange=()=>{appearance.theme=$('themeSelect').value;saveAppearance();};
$('wallpaperSelect').onchange=()=>{appearance.wallpaper=$('wallpaperSelect').value;saveAppearance();};
$('searchOpen').onclick=()=>{$('chatSearchBox').hidden=!$('chatSearchBox').hidden;if(!$('chatSearchBox').hidden)$('chatSearch').focus();else{chatQuery='';$('chatSearch').value='';renderMessages(currentMessages);}};
$('chatSearch').oninput=()=>{chatQuery=$('chatSearch').value.trim().toLowerCase();renderMessages(currentMessages);};
$('inboxSearch').oninput=()=>{inboxQuery=$('inboxSearch').value.trim().toLowerCase();renderList();};
$('emojiOpen').onclick=()=>{$('emojiPanel').hidden=!$('emojiPanel').hidden;};
for (const emoji of emojis) {
  const btn=document.createElement('button');btn.type='button';btn.textContent=emoji;btn.setAttribute('aria-label','Insert '+emoji);
  btn.onclick=()=>{const box=$('message');const text=box.value;const start=box.selectionStart,end=box.selectionEnd;if(text.length+emoji.length-(end-start)<=1000){box.setRangeText(emoji,start,end,'end');box.focus();}$('emojiPanel').hidden=true;};
  $('emojiPanel').append(btn);
}
$('gifOpen').onclick=()=>{$('mediaError').textContent='';$('mediaUrl').value='';$('mediaDialog').showModal();};
$('mediaClose').onclick=()=>$('mediaDialog').close();
$('mediaInsert').onclick=()=>{const url=safeLink($('mediaUrl').value);if(!url||url.href.length>1000){$('mediaError').textContent='Enter a valid HTTPS link (up to 1000 characters).';return;}if($('message').value.trim()&&!confirm('Replace your draft with this link?'))return;$('message').value=url.href;$('mediaDialog').close();$('message').focus();};
$('newChat').onclick=async()=>{
  if(admin||!auth||sending||!confirm('Start a new chat? You will lose access to the old conversation in this browser. Its stored messages will remain with the owner.'))return;
  $('settingsDialog').close();resetSearch();$('visitorName').value='';$('message').value='';visitorLoaded=false;syncSend();empty('Starting new chat…');
  try{await signOut(auth);}catch(error){info(error.message,true);}
};
$('blockChat').onclick=async()=>{
  if(!admin||!activeChat)return;
  const target=activeChat,blocked=chats[target]?.blocked===true;
  if(!confirm(blocked?'Unblock this chat?':'Block this conversation from sending more messages?'))return;
  try{await set(ref(db,'chats/'+target+'/blocked'),!blocked);info(blocked?'Chat unblocked.':'Chat blocked.');}catch(error){info('Could not update chat: '+error.message,true);}
};
start().catch(fail);
