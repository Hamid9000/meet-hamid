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
const mediaEndpoint = 'https://inbvrkrhlkiagvzvjikc.supabase.co/functions/v1/chat-media';
const mediaPublicKey = 'sb_publishable_ynElTuoPnl3NhW8TfjCgRA_3Zno81KY';
const attachmentPattern = /^\[\[attachment:([a-f0-9-]{36})\]\] (.+)$/i;
const parseAttachment = text => attachmentPattern.exec(String(text || ''));
function friendlyText(text) { text=String(text||''); const a = parseAttachment(text); return a ? '📎 ' + a[2] : text; }
async function mediaRequest(action, chatId, id, file, user = auth.currentUser) {
  if (!user) throw new Error('Sign in required.');
  const form = new FormData();
  form.set('action',action); form.set('chatId',chatId);
  if (id) form.set('id',id);
  if (file) form.set('file',file);
  const response = await fetch(mediaEndpoint,{method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),apikey:mediaPublicKey},body:form});
  const data = await response.json().catch(()=>({error:'Attachment service unavailable'}));
  if (!response.ok) throw new Error(data.error || 'Attachment request failed.');
  return data;
}
function renderAttachment(body, attachment, target) {
  body.classList.add('attachment');
  const title=document.createElement('strong');title.textContent='📎 '+attachment[2];
  const open=document.createElement('button');open.type='button';open.className='secondary';open.textContent='Open';
  const download=document.createElement('button');download.type='button';download.className='secondary';download.textContent='Download';
  const controls=document.createElement('div');controls.className='attachment-controls';controls.append(open,download);
  const preview=document.createElement('div');preview.className='attachment-preview';
  const load=async(action,button)=>{
    button.disabled=true;
    try {
      const media=await mediaRequest(action,target,attachment[1]);
      if (!body.isConnected) return;
      if (action==='view' && media.inline) {
        const element=document.createElement(media.mime.startsWith('image/')?'img':'audio');
        if(element.tagName==='IMG'){element.alt=media.name;element.referrerPolicy='no-referrer';}
        else {element.controls=true;element.preload='metadata';}
        element.src=media.url;
        preview.replaceChildren(element);
        element.onerror=()=>{preview.textContent='Preview expired or unavailable. Tap Open again.';};
      } else {
        const link=document.createElement('a');link.href=media.url;link.rel='noreferrer';link.textContent='Save '+media.name;
        preview.replaceChildren(link);
        link.click();
      }
    }catch(error){preview.textContent=error.message;}
    finally{button.disabled=false;}
  };
  open.onclick=()=>load('view',open);download.onclick=()=>load('download',download);
  body.append(title,controls,preview);
}
const admin = new URLSearchParams(location.search).get('admin') === '1';
let auth, db, uid, activeChat, unsubscribe, connected = false, sending = false;
let notificationRegistration;
async function registerOwnerApp() {
  if ('serviceWorker' in navigator) {
    try { notificationRegistration = await navigator.serviceWorker.register('./owner-sw.js'); } catch (error) { console.warn('App registration:', error); }
  }
}
async function showOwnerNotification(test = false) {
  const title = test ? 'Meet Hamid — Test notification' : 'Meet Hamid — New message';
  const body = test ? 'Notifications are enabled.' : (admin ? 'A visitor sent a message.' : 'You received a reply.');
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const registration = notificationRegistration || await navigator.serviceWorker?.getRegistration();
    if (registration?.active) {
      await registration.showNotification(title, {body, icon:'./owner-icon-192.svg', tag:admin?'meet-hamid-inbox':'meet-hamid-visitor', silent:true, data:{url:admin?'./?admin=1':'./'}});
    } else { new Notification(title, {body,silent:true}); }
    return true;
  } catch (error) { console.warn('Notification:', error); return false; }
}
async function notifyOwner(chatId) { await notifyIncoming(chatId); }
let chats = {}, received = new Set(), unread = new Map(), initialized = false;
let visitorName = '', visitorLoaded = false, visitorBlocked = false;
let sharedChats=new Map(), nameTarget=null, nameSaving=false, profileTarget=null, profileSaving=false;
let epoch=0,lastList=0,lastGet=0,fetchingList=false,fetchingGet=false,lastInteraction=Date.now(),lastTyping=0,typingTimer,typingTarget=null,lastSeen=new Map();
const titleEndpoint='https://inbvrkrhlkiagvzvjikc.supabase.co/functions/v1/chat-titles';
async function titleRequest(action,chatId,fields={}){
 const user=auth.currentUser;if(!user)throw new Error('Sign in required.');
 const res=await fetch(titleEndpoint,{method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),apikey:mediaPublicKey,'Content-Type':'application/json'},body:JSON.stringify({action,chatId,...fields})});
 const data=await res.json().catch(()=>({error:'Chat settings unavailable'}));if(!res.ok)throw new Error(data.error||'Could not update chat.');return data;
}
function mergeShared(id,values){sharedChats.set(id,{...(sharedChats.get(id)||{}),...values});}
function renderAvatar(node,id){
 if(!node)return;const row=sharedChats.get(id)||{},old=node.querySelector('img');
 if(row.avatar_id&&row.avatar_url){
  if(old&&old.dataset.avatarId===row.avatar_id)return;
  const img=document.createElement('img');img.alt='';img.referrerPolicy='no-referrer';img.dataset.avatarId=row.avatar_id;img.src=row.avatar_url;
  img.onerror=()=>{if(node.contains(img))node.textContent=initials(displayName(id));};node.replaceChildren(img);
 }else if(!row.avatar_id||!old)node.textContent=initials(displayName(id));
}
function updateSharedUI(){
 if(!activeChat){$('typingStatus').hidden=true;return;}
 $('chatTitle').textContent=displayName(activeChat);renderAvatar($('chatAvatar'),activeChat);
 const card=$('messages').querySelector('.welcome-card');if(card){const h=card.querySelector('strong');if(h)h.textContent=displayName(activeChat);renderAvatar(card.querySelector('.welcome-avatar'),activeChat);}
 $('typingStatus').hidden=!(Number(sharedChats.get(activeChat)?.typing_until)>Date.now());updateTicks();
}
async function refreshList(force=false){
 if(!admin||auth?.currentUser?.uid!==adminUid||fetchingList||(!force&&Date.now()-lastList<25000))return;
 fetchingList=true;lastList=Date.now();const rev=epoch;
 try{const d=await titleRequest('list');if(rev!==epoch||auth.currentUser?.uid!==adminUid)return;for(const row of d.titles||[])mergeShared(row.chat_id,row);renderList();updateSharedUI();}catch{}finally{fetchingList=false;}
}
async function refreshActive(force=false){
 if(!activeChat||!auth?.currentUser||fetchingGet||(!force&&Date.now()-lastGet<3000))return;
 const target=activeChat,user=auth.currentUser,rev=epoch;fetchingGet=true;lastGet=Date.now();
 try{const d=await titleRequest('get',target);if(rev!==epoch||auth.currentUser?.uid!==user.uid)return;mergeShared(target,d);if(activeChat===target)updateSharedUI();}catch{}finally{fetchingGet=false;}
}
const promptKey=(role,id)=>'meet-hamid-shared-title-prompt:'+role+':'+id;
function wasPrompted(role,id){try{return localStorage.getItem(promptKey(role,id))==='1';}catch{return false;}}
function notePrompt(role,id){try{localStorage.setItem(promptKey(role,id),'1');}catch{}}
function openNameDialog(target){if(locked||!target||$('nameDialog').open||nameSaving)return;nameTarget=target;notePrompt(admin?'owner':'visitor',target);$('nameTitle').textContent='Rename chat';$('nameExplanation').textContent='Both people will see this same title.';$('nameInput').value=displayName(target)==='Stranger'?'':displayName(target);$('nameError').textContent='';$('nameDialog').showModal();}
function maybePromptName(target,first){if(first&&activeChat===target&&displayName(target)==='Stranger'&&!wasPrompted(admin?'owner':'visitor',target))openNameDialog(target);}
$('renameChat').onclick=()=>fromDialog($('chatMenu'),()=>openNameDialog(activeChat));
$('nameSkip').onclick=()=>{if(!nameSaving)$('nameDialog').close();};
$('nameDialog').addEventListener('cancel',e=>{if(nameSaving)e.preventDefault();});
function setNameBusy(v){nameSaving=v;$('nameSave').disabled=v;$('nameSkip').disabled=v;$('nameInput').disabled=v;}
$('nameForm').onsubmit=async e=>{
 e.preventDefault();if(nameSaving||!nameTarget)return;const target=nameTarget,title=$('nameInput').value.trim();
 if(!title||title.length>60){$('nameError').textContent='Enter a chat title (1–60 characters), or skip.';return;}
 setNameBusy(true);$('nameError').textContent='';
 try{await titleRequest('save',target,{title});epoch++;mergeShared(target,{title});updateSharedUI();if(admin)renderList();$('nameDialog').close();}
 catch(error){$('nameError').textContent=error.message;}finally{setNameBusy(false);}
};
$('chatAvatar').onclick=()=>{if(!activeChat||(!admin&&(visitorBlocked||visitorLocalBlocked())))return;profileTarget=activeChat;$('profileFile').value='';$('profileError').textContent='';renderAvatar($('profilePreview'),profileTarget);$('profileDialog').showModal();};
$('profileClose').onclick=()=>{if(!profileSaving)$('profileDialog').close();};
$('profileDialog').addEventListener('cancel',e=>{if(profileSaving)e.preventDefault();});
async function changePhoto(remove=false){
 if(profileSaving||!profileTarget)return;const target=profileTarget,file=$('profileFile').files[0];let uploaded,saved=false;
 if(!remove&&(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024)){$('profileError').textContent='Select a JPG, PNG or WebP photo up to 5 MB.';return;}
 profileSaving=true;$('profileSave').disabled=true;$('profileRemove').disabled=true;$('profileError').textContent='Saving…';
 try{if(!remove)uploaded=await mediaRequest('upload',target,null,file);await titleRequest('avatar',target,{avatarId:uploaded?.id||''});saved=true;epoch++;mergeShared(target,{avatar_id:uploaded?.id||null,avatar_url:null});
 if(uploaded){try{const media=await mediaRequest('view',target,uploaded.id);mergeShared(target,{avatar_url:media.url});}catch{}}
 updateSharedUI();if(admin)renderList();$('profileDialog').close();
 }catch(error){if(uploaded&&!saved)try{await mediaRequest('delete',target,uploaded.id);}catch{}$('profileError').textContent=error.message;}
 finally{profileSaving=false;$('profileSave').disabled=false;$('profileRemove').disabled=false;}
}
$('profileSave').onclick=()=>void changePhoto(false);$('profileRemove').onclick=()=>void changePhoto(true);
function updateTicks(){
 if(!activeChat)return;const state=sharedChats.get(activeChat)||{};
 $('messages').querySelectorAll('.read-tick').forEach(el=>{const time=Number(el.dataset.time),id=el.dataset.messageId,seen=Number(state.seen||0)>time||(Number(state.seen||0)===time&&String(state.seen_id||'')>=id);el.textContent=seen?'✓✓':'✓';el.classList.toggle('seen',seen);el.title=seen?'Seen':'Sent';el.setAttribute('aria-label',seen?'Seen':'Sent');});
}
async function markSeen(){
 if(locked||!activeChat||document.hidden||!document.hasFocus()||chatQuery||(!admin&&(visitorBlocked||visitorLocalBlocked())))return;
 const target=activeChat,other=admin?'visitor':'admin',latest=visibleEntries(currentMessages,target).filter(([,m])=>m.sender===other).at(-1);
 if(!latest||typeof latest[1].createdAt!=='number')return;
 const [id,msg]=latest,old=lastSeen.get(target);if(old&&old.time===msg.createdAt&&old.id===id)return;
 lastSeen.set(target,{time:msg.createdAt,id});lastInteraction=Date.now();
 try{await titleRequest('presence',target,{seen:msg.createdAt,seenId:id});}catch{if(lastSeen.get(target)?.id===id)lastSeen.delete(target);}
}
async function updateTyping(target,typing){if(!target||!auth?.currentUser)return;try{await titleRequest('presence',target,{typing});}catch{}}
function stopTyping(){clearTimeout(typingTimer);const target=typingTarget;typingTarget=null;lastTyping=0;if(target)void updateTyping(target,false);}
$('message').addEventListener('input',()=>{if(!activeChat||!connected||!$('message').value.trim()){stopTyping();return;}lastInteraction=Date.now();const target=activeChat;if(typingTarget&&typingTarget!==target)stopTyping();if(typingTarget!==target||Date.now()-lastTyping>4500){typingTarget=target;lastTyping=Date.now();void updateTyping(target,true);}clearTimeout(typingTimer);typingTimer=setTimeout(stopTyping,6500);});
setInterval(()=>{if(document.hidden||!auth?.currentUser)return;if(admin)void refreshList();if(activeChat&&Date.now()-lastGet>(Date.now()-lastInteraction<120000?4000:20000))void refreshActive();if(activeChat&&Number(sharedChats.get(activeChat)?.typing_until||0)<=Date.now())$('typingStatus').hidden=true;},2000);
let currentMessages = {}, chatQuery = '', inboxQuery = '';
const emojiGroups = [
 {name:'Smileys',icon:'😀',items:'😀 grin happy|😃 smile|😄 laugh|😁 grin|😆 laugh|😅 sweat|😂 tears laugh|🤣 rolling laugh|😊 blush smile|🙂 smile|🙃 upside down|😉 wink|😍 heart eyes love|🥰 love|😘 kiss|😗 kiss|😋 yummy|😛 tongue|😜 wink tongue|🤪 silly|🤔 think|🫢 surprise|🤭 giggle|😎 cool|🤓 nerd|🥳 party|😇 angel|😴 sleep|🥱 yawn|😐 neutral|😑 expressionless|🙄 eye roll|😬 grimace|😮 surprise|😱 scream|😢 sad|😭 cry|🥺 pleading|😡 angry|🤯 mind blown'},
 {name:'People',icon:'👋',items:'👋 wave hello|✋ hand|🤚 hand|👌 okay|✌️ peace|🤞 fingers crossed|🤟 love|🤙 call|👍 thumbs up yes|👎 thumbs down no|👏 clap|🙌 celebrate|🫶 heart hands|🤝 handshake|🙏 pray thanks|💪 strong|🫂 hug|🧑 person|👩 woman|👨 man'},
 {name:'Nature',icon:'🌿',items:'🐶 dog|🐱 cat|🐭 mouse|🐰 rabbit|🦊 fox|🐻 bear|🐼 panda|🦋 butterfly|🐝 bee|🌹 rose|🌷 tulip|🌸 flower|🌻 sunflower|🌿 leaf|🌳 tree|🌴 palm|☀️ sun|🌙 moon|⭐ star|🌈 rainbow|🌧️ rain|🔥 fire|🌊 wave'},
 {name:'Food',icon:'☕',items:'☕ coffee tea|🍵 tea|🥤 drink|🍕 pizza|🍔 burger|🍟 fries|🍜 noodles|🍚 rice|🍛 curry|🥗 salad|🍎 apple|🍌 banana|🍓 strawberry|🍇 grapes|🍉 watermelon|🍰 cake|🎂 birthday|🍫 chocolate|🍦 ice cream'},
 {name:'Activities',icon:'⚽',items:'⚽ football|🏏 cricket|🏀 basketball|🎾 tennis|🏸 badminton|🎮 game|🎲 dice|🎯 target|🏆 trophy|🥇 gold medal|🎨 art|🎵 music|🎧 headphones|🎬 movie|🎉 celebration|🎁 gift'},
 {name:'Travel',icon:'🚗',items:'🚗 car|🚕 taxi|🚌 bus|🚆 train|✈️ plane|🚀 rocket|🚲 cycle|🏍️ motorcycle|🚤 boat|🏠 home|🏢 office|🏖️ beach|⛰️ mountain|🗺️ map|📍 location'},
 {name:'Symbols',icon:'💜',items:'❤️ red heart love|💜 purple heart|💙 blue heart|💚 green heart|🤍 white heart|🖤 black heart|💕 hearts|💖 sparkling heart|💔 broken heart|✨ sparkle|✅ check|❌ cross|💯 hundred|⚠️ warning|❓ question|❗ exclamation|💬 chat|📌 pin|📎 attachment|📸 camera|🔔 bell|💡 idea|🎶 music|🕊️ peace'}
];
const settingsKey = 'meet-hamid-appearance-v1';
let appearance = {theme:'system',wallpaper:'mint'};
try { appearance = {...appearance,...JSON.parse(localStorage.getItem(settingsKey)||'{}')}; } catch {}
const chatPrefsKey='meet-hamid-'+(admin?'owner':'visitor')+'-conversation-preferences-v1';
let conversationPrefs=readLocal(chatPrefsKey,{}), settingsTarget=null;
function chatPreference(id){return id&&Object.hasOwn(conversationPrefs,id)?conversationPrefs[id]:{};}
function chatWallpaperFor(id){return chatPreference(id).wallpaper||appearance.wallpaper;}
function chatSoundFor(id){return chatPreference(id).sound||notificationPrefs.sound;}
const prefersDark = matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  const theme = ['system','light','dark'].includes(appearance.theme) ? appearance.theme : 'system';
  const wallpaper = ["mint","ocean","sand","rose","plain","slate","sky","forest","lavender","midnight","heart","blush","sunset","peach","starlove"].includes(appearance.wallpaper) ? appearance.wallpaper : 'mint';
  document.documentElement.dataset.theme = theme === 'system' ? (prefersDark.matches ? 'dark' : 'light') : theme;
  const requested=chatWallpaperFor(activeChat);
  const validWallpapers=Array.from($('wallpaperSelect').options,o=>o.value);
  document.documentElement.dataset.wallpaper = validWallpapers.includes(requested)?requested:wallpaper;
  $('themeSelect').value = theme;
  $('wallpaperSelect').value = wallpaper;
  $('wallpaperPreview').dataset.wallpaper = wallpaper;
}
function saveAppearance() { try { localStorage.setItem(settingsKey,JSON.stringify(appearance)); } catch {} applyAppearance(); }
applyAppearance();
prefersDark.addEventListener?.('change',applyAppearance);
function safeLink(text) { try { const url=new URL(text.trim()); return url.protocol==='https:' && !url.username && !url.password ? url : null; } catch { return null; } }
function isGif(url) { return !!url && (/^media\d*\.giphy\.com$/.test(url.hostname) || url.hostname==='i.giphy.com' || url.hostname==='media.tenor.com') && /\.gif$/i.test(url.pathname); }
function resetSearch() { chatQuery=''; $('chatSearch').value=''; $('chatSearchBox').hidden=true; closePickers(); }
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
  applyAppearance();
  $('chatMoreOpen').disabled=!activeChat||locked;
  const disabled = locked || !activeChat || (!admin && (visitorBlocked || visitorLocalBlocked() || !visitorLoaded));
  $('send').disabled = !connected || disabled || sending;
  $('message').disabled = disabled;
  $('emojiOpen').disabled = disabled;
  $('gifOpen').disabled = disabled || !connected || sending;
  if(recordSession&&(disabled||!connected||recordSession.target!==activeChat))cancelVoice();
  $('voiceOpen').disabled = disabled || !connected || sending;
  if (disabled || sending) closePickers();
  const name=activeChat?displayName(activeChat):'Inbox';
  if(activeChat){$('chatTitle').textContent=name;renderAvatar($('chatAvatar'),activeChat);}else $('chatAvatar').textContent=initials(name);
  $('chatAvatar').disabled=disabled||!connected;
  $('chatSubline').textContent=activeChat?((admin&&chats[activeChat]?.blocked)||(!admin&&visitorLocalBlocked())?'Blocked':(connected?'Shared chat':'Connecting…')):'Select a chat';
  $('searchOpen').disabled = !activeChat;
  $('newChat').hidden = admin;
  $('visitorMenuOpen').hidden=false; $('visitorMenuOpen').textContent='☰'; $('settingsPin').hidden=false;
  $('drawerStatus').textContent=connected?'Online':'Offline / connecting';
  $('renameChat').hidden=!activeChat;
  $('renameChat').disabled=disabled||!connected;
  document.querySelectorAll('.quick-message').forEach(button=>button.disabled=!connected||disabled||sending);
  $('blockChat').hidden=!activeChat;
  $('blockChat').disabled=!activeChat||(!connected&&admin);
  if(activeChat)$('blockActionLabel').textContent=admin?(chats[activeChat]?.blocked?'Unblock':'Block'):(visitorLocalBlocked()?'Unblock replies (this browser)':'Block replies (this browser)');
}
function initials(name) { return String(name||'H').trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]||'').join('').toUpperCase() || 'H'; }
function empty(text) {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  if(!activeChat||chatQuery){$('messages').replaceChildren(p);return;}
  const card=document.createElement('div');card.className='welcome-card';
  const avatar=document.createElement('div');avatar.className='welcome-avatar';renderAvatar(avatar,activeChat);
  const heading=document.createElement('strong');heading.textContent=displayName(activeChat);
  card.append(avatar,heading,p);
  if(!admin&&!visitorBlocked&&!visitorLocalBlocked()){const choices=document.createElement('div');choices.className='quick-choices';for(const text of ['👋 Hi','Hello Hamid','How are you?']){const button=document.createElement('button');button.type='button';button.className='quick-message';button.textContent=text;button.disabled=!connected||sending||!visitorLoaded;button.onclick=()=>void sendText(text,false);choices.append(button);}const own=document.createElement('button');own.type='button';own.className='quick-own';own.textContent='Type your own message';own.onclick=()=>$('message').focus();choices.append(own);card.append(choices);}
  $('messages').replaceChildren(card);
}
function renderMessages(messages) {
  currentMessages = messages || {};
  const all = visibleEntries(currentMessages,activeChat);
  const items = chatQuery ? all.filter(([,m]) => String(m.text || '').toLowerCase().includes(chatQuery)) : all;
  if (!items.length) {
    empty(chatQuery ? 'No matching messages.' : (admin ? 'No messages yet.' : 'Start a conversation by sending a message.'));
    return;
  }
  const area = $('messages');
  const fragment = document.createDocumentFragment();
  let previousDay='';
  for (const [messageId, message] of items) {
    const day=new Date(message.createdAt).toLocaleDateString();
    if(day!==previousDay){const divider=document.createElement('div');divider.className='date-chip';divider.textContent=day===new Date().toLocaleDateString()?'Today':new Date(message.createdAt).toLocaleDateString([], {day:'numeric',month:'short',year:'numeric'});fragment.append(divider);previousDay=day;}
    const bubble = document.createElement('div');
    bubble.className = 'bubble' + (message.sender === (admin ? 'admin' : 'visitor') ? ' mine' : '');
    const body = document.createElement('div');
    body.className='bubble-body';
    const attachment = parseAttachment(message.text);
    const url = safeLink(message.text);
    if (attachment) renderAttachment(body,attachment,activeChat);
    else if (url) {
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
    time.textContent = date.toLocaleString([], {hour:'numeric',minute:'2-digit'});
    const meta=document.createElement('div');meta.className='message-meta';
    const more=document.createElement('button');more.className='message-more';more.type='button';more.textContent='⋯';more.setAttribute('aria-label','Message actions');
    const menu=document.createElement('div');menu.className='message-actions';menu.hidden=true;
    more.onclick=()=>{menu.hidden=!menu.hidden;};
    const copy=document.createElement('button');copy.type='button';copy.textContent='Copy';
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(friendlyText(message.text));info('Copied.');}catch{info('Could not copy. Select the message manually.',true);}menu.hidden=true;};
    menu.append(copy);
    if (message.sender===(admin?'admin':'visitor')) {
      const del=document.createElement('button');del.type='button';del.textContent='Delete';del.className='danger-action';
      del.onclick=async()=>{if(!confirm('Delete this message from the conversation? This cannot be undone.'))return;
        try{
          const target=activeChat;
          await set(ref(db,'chats/'+target+'/messages/'+messageId),null);
          if(attachment) {
            try{await mediaRequest('delete',target,attachment[1]);}
            catch{info('Message deleted. File cleanup could not be completed.',true);return;}
          }
          info('Message deleted.');
        }catch(error){info('Could not delete message: '+error.message,true);}
      };
      menu.append(del);
    }
    meta.append(time);
    if(message.sender===(admin?'admin':'visitor')){const tick=document.createElement('span');tick.className='read-tick';tick.dataset.time=message.createdAt;tick.dataset.messageId=messageId;tick.textContent='✓';meta.append(tick);}
    meta.append(more);
    bubble.append(body,meta,menu);
    fragment.append(bubble);
  }
  area.replaceChildren(fragment);
  area.scrollTop = area.scrollHeight;updateTicks();void markSeen();
}
function lastMessage(chat,id) {
  return visibleEntries(chat?.messages,id).at(-1)?.[1];
}
function displayName(id) { return sharedChats.get(id)?.title || 'Stranger'; }
function markRead(id) {
  const newest = sorted(chats[id]?.messages).at(-1);
  if (newest) readMarkers[id] = {key:newest[0],time:newest[1].createdAt || 0};
  try { localStorage.setItem(readStorageKey, JSON.stringify(readMarkers)); } catch {}
  unread.delete(id);
}
function refreshUnread() {
  unread.clear();
  for (const [id, chat] of Object.entries(chats)) {
    const entries = visibleEntries(chat.messages,id);
    const saved = readMarkers[id];
    let marker = entries.findIndex(([key]) => key === (typeof saved === 'string' ? saved : saved?.key));
    if (marker < 0 && saved && typeof saved === 'object') marker = entries.findLastIndex(([key,msg]) => msg.createdAt < saved.time || (msg.createdAt === saved.time && key.localeCompare(saved.key) <= 0));
    const lastReply = entries.findLastIndex(([, msg]) => msg.sender === 'admin');
    const count = entries.slice(Math.max(marker, lastReply) + 1).filter(([, msg]) => msg.sender === 'visitor').length;
    if (count) unread.set(id, count);
  }
}
function selectChat(id) {
  if (activeChat !== id) { stopTyping(); $('message').value = ''; resetSearch(); $('typingStatus').hidden=true;lastGet=0; }
  activeChat = id;
  lastInteraction=Date.now();void refreshActive(true);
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
  document.title = locked ? 'Meet Hamid — Locked' : (count ? '(' + count + ') ' : '') + 'Meet Hamid — Inbox';
  $('inboxCount').textContent = count ? String(count) : '';
  $('inboxCount').hidden = !count;
  if (navigator.setAppBadge && count) navigator.setAppBadge(count).catch(()=>{});
  else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(()=>{});
  const list = $('conversations');
  list.replaceChildren();
  const ordered = Object.entries(chats).filter(([id,chat]) => !inboxQuery || (displayName(id)+' '+id+' '+(lastMessage(chat,id)?.text||'')).toLowerCase().includes(inboxQuery)).sort((a,b) =>
    (lastMessage(b[1],b[0])?.createdAt || 0) - (lastMessage(a[1],a[0])?.createdAt || 0));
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
    preview.textContent = friendlyText(lastMessage(chat,id)?.text) || 'No messages';
    const avatar=document.createElement('span');avatar.className='inbox-avatar';renderAvatar(avatar,id);
    const copy=document.createElement('span');copy.className='conversation-copy';copy.append(title,preview);
    if(displayName(id)==='Stranger'){const idLabel=document.createElement('span');idLabel.className='private-chat-id';idLabel.textContent='ID '+shortId(id);copy.append(idLabel);}
    if(chat.blocked===true){const blocked=document.createElement('span');blocked.className='blocked-label';blocked.textContent='Blocked';copy.append(blocked);}
    const right=document.createElement('span');right.className='conversation-right';
    const recent=lastMessage(chat,id);if(recent){const time=document.createElement('span');time.textContent=new Date(recent.createdAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});right.append(time);}
    if(unread.has(id)){const badge=document.createElement('span');badge.className='unread-badge';badge.textContent=unread.get(id);right.append(badge);}
    button.title=detail.textContent;button.append(avatar,copy,right);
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
        void notifyOwner(id);
      }
      received.add(identifier);
    }
  }
  initialized = true;
  if (activeChat && !chats[activeChat]) { activeChat = null; $('workspace').classList.remove('chat-open'); }
  if (activeChat && !document.hidden && !locked) markRead(activeChat);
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
  // Preserve the owner's saved persistence preference; visitors keep their chat identity.
  if (!admin) await setPersistence(auth, browserLocalPersistence);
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
      $('renameChat').hidden = true;
      if (!user || uid !== adminUid) {
        $('workspace').hidden = true;
        $('login').hidden = false;
        activeChat = null;
        $('workspace').classList.remove('chat-open');
        chats = {}; sharedChats.clear();epoch++;lastSeen.clear();received.clear(); unread.clear(); initialized = false;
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
      info('Notifications only work on supported browsers while this inbox is open.');
      unsubscribe = onValue(ref(db, 'chats'), receiveChats, fail);
      void refreshList(true);
    } else {
      if (!user) {
        activeChat=null;sharedChats.clear();epoch++;lastSeen.clear();lastGet=0;visitorLoaded=false;visitorName='';visitorBlocked=false;visitorReceived.clear();visitorInitialized=false;syncSend();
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
        if (visitorBlocked) info('This chat is blocked by the owner.',true); else if(visitorLocalBlocked()) info('Replies are blocked locally in this browser.',true); else info(privacy);
        for(const [key,msg] of sorted(data.messages)) { if(visitorInitialized && !visitorReceived.has(key) && msg.sender==='admin') void notifyIncoming(uid); visitorReceived.add(key); }
        visitorInitialized=true;
        visitorLoaded = true;
        // Name is optional and can be added after the first message.
        $('chatTitle').textContent = displayName(activeChat);void refreshActive();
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
    await setPersistence(auth, $('rememberMe').checked ? browserLocalPersistence : browserSessionPersistence);
    await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value);
    $('password').value = '';
  } catch (error) { fail(error); }
  finally { button.disabled = false; }
});
function returnToInbox() {
  if(!admin||locked||auth?.currentUser?.uid!==adminUid)return;
  stopTyping();activeChat = null;$('typingStatus').hidden=true;
  resetSearch();inboxQuery='';$('inboxSearch').value='';
  $('workspace').classList.remove('chat-open');
  $('message').value = '';
  $('chatTitle').textContent = 'Your inbox';
  $('chatHint').hidden = false;
      $('chatHint').textContent = 'Select a conversation.';
  empty('Select a conversation to reply.');
  renderList();
  syncSend();
};
document.addEventListener('visibilitychange',()=>{if(document.hidden){stopTyping();if(pinRecord) lockChat();return;}lastInteraction=Date.now();if(admin&&auth?.currentUser?.uid===adminUid){if(activeChat&&!locked)markRead(activeChat);refreshUnread();renderList();void refreshList(true);}void refreshActive(true);void markSeen();});
window.addEventListener('focus',()=>{lastInteraction=Date.now();void refreshActive(true);void markSeen();});
function isFirstMessage(target){
  const messages=admin?chats[target]?.messages:currentMessages;
  return !Object.values(messages||{}).some(message=>message.sender===(admin?'admin':'visitor'));
}
async function writeChatMessage(target,text) {
  const messageRef=push(ref(db,'chats/'+target+'/messages'));
  await set(messageRef,{sender:admin?'admin':'visitor',text,createdAt:serverTimestamp()});
}
async function uploadAttachment(file) {
  if (recordSession || !file || !activeChat || !connected || sending || (!admin && (visitorBlocked||visitorLocalBlocked()))) return;
  if (file.size<1 || file.size>5*1024*1024) {info('Choose a file up to 5 MB.',true);return;}
  const target=activeChat,user=auth.currentUser,first=isFirstMessage(target);lastInteraction=Date.now();
  sending=true;syncSend();info('Uploading attachment…');
  let result;
  try{
    result=await mediaRequest('upload',target,null,file,user);
    if(auth.currentUser?.uid!==user?.uid)throw new Error('Session changed. Please try again.');
    if(visitorLocalBlocked(target))throw new Error('Replies are blocked locally.');
    await writeChatMessage(target,'[[attachment:'+result.id+']] '+result.name);
    info('Attachment sent.');maybePromptName(target,first);
  }catch(error){
    if(result)try{await mediaRequest('delete',target,result.id,null,user);}catch{}
    info('Could not send attachment: '+error.message,true);
  }finally{sending=false;syncSend();}
}
// A single voice capture path: hold the mic, release to send, swipe left to cancel.
let recordSession=null;
const voiceButton=$('voiceOpen');
function recordingUI(session,status){
 $('voiceRecordingBar').hidden=!session;
 voiceButton.classList.toggle('recording',!!session);
 voiceButton.setAttribute('aria-pressed',String(!!session));
 if(session){$('voiceRecordingStatus').textContent=status;$('voiceElapsed').textContent='0:00';}
}
function stopVoiceTracks(session){session?.stream?.getTracks().forEach(track=>track.stop());}
function cancelVoice(message=''){
 const session=recordSession;if(!session)return;
 recordSession=null;clearTimeout(session.limit);clearInterval(session.ticker);
 if(session.recorder&&session.recorder.state!=='inactive')try{session.recorder.stop();}catch{}
 stopVoiceTracks(session);recordingUI(null);
 if(message)info(message);
}
function finishVoice(){
 const session=recordSession;if(!session)return;
 if(!session.recorder||session.recorder.state!=='recording'){cancelVoice('Hold the microphone again after granting permission.');return;}
 session.send=true;clearTimeout(session.limit);clearInterval(session.ticker);
 $('voiceRecordingStatus').textContent='Sending voice…';
 try{session.recorder.stop();stopVoiceTracks(session);}catch{cancelVoice('Could not finish recording.');}
}
async function beginVoice(pointerId=null,x=0){
 if(recordSession||locked||!activeChat||!connected||sending||(!admin&&(visitorBlocked||visitorLocalBlocked()||!visitorLoaded)))return;
 if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){info('Voice recording is unavailable in this browser.',true);return;}
 closePickers();
 const session={target:activeChat,user:auth.currentUser?.uid,pointerId,x,chunks:[],send:false,started:0};
 recordSession=session;recordingUI(session,'Allow microphone access…');
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  if(recordSession!==session||locked||activeChat!==session.target){stream.getTracks().forEach(t=>t.stop());return;}
  session.stream=stream;
  const types=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'];
  const type=types.find(t=>MediaRecorder.isTypeSupported(t));
  session.recorder=new MediaRecorder(stream,type?{mimeType:type}:undefined);
  session.recorder.ondataavailable=e=>{if(e.data.size)session.chunks.push(e.data);};
  session.recorder.onerror=()=>{if(recordSession===session)cancelVoice('Microphone recording failed.');};
  session.recorder.onstop=async()=>{
    stopVoiceTracks(session);clearTimeout(session.limit);clearInterval(session.ticker);
    if(recordSession!==session)return;
    recordSession=null;recordingUI(null);
    if(!session.send||activeChat!==session.target||auth.currentUser?.uid!==session.user||locked)return;
    if(Date.now()-session.started<250||!session.chunks.length){info('Hold the microphone a little longer.',true);return;}
    const mime=(session.recorder.mimeType||session.chunks[0]?.type||'audio/webm').split(';')[0];
    const extension=mime.includes('ogg')?'ogg':mime.includes('mp4')?'m4a':'webm';
    const file=new File(session.chunks,'Voice message.'+extension,{type:mime});
    await uploadAttachment(file);
  };
  session.recorder.start();session.started=Date.now();
  recordingUI(session,pointerId===null?'Recording… tap mic to send':'Recording… slide left to cancel');
  session.ticker=setInterval(()=>{if(recordSession===session)$('voiceElapsed').textContent='0:'+String(Math.min(45,Math.floor((Date.now()-session.started)/1000))).padStart(2,'0');},250);
  session.limit=setTimeout(()=>{if(recordSession===session)finishVoice();},45000);
 }catch(error){if(recordSession===session){cancelVoice();info('Microphone unavailable or permission denied.',true);}}
}
voiceButton.addEventListener('pointerdown',event=>{
 if(event.button!==0||!event.isPrimary||voiceButton.disabled)return;
 event.preventDefault();
 if(recordSession){if(recordSession.pointerId===null)finishVoice();return;}
 try{voiceButton.setPointerCapture(event.pointerId);}catch{}
 void beginVoice(event.pointerId,event.clientX);
});
voiceButton.addEventListener('pointermove',event=>{
 if(recordSession?.pointerId===event.pointerId&&recordSession.x-event.clientX>75)cancelVoice('Voice recording cancelled.');
});
voiceButton.addEventListener('pointerup',event=>{if(recordSession?.pointerId===event.pointerId)finishVoice();});
voiceButton.addEventListener('pointercancel',event=>{if(recordSession?.pointerId===event.pointerId)cancelVoice('Voice recording cancelled.');});
voiceButton.addEventListener('lostpointercapture',event=>{if(recordSession?.pointerId===event.pointerId&&!recordSession.send)cancelVoice();});
voiceButton.addEventListener('contextmenu',event=>event.preventDefault());
voiceButton.addEventListener('click',event=>{if(event.detail===0){if(recordSession)finishVoice();else void beginVoice();}});
$('voiceCancel').onclick=()=>cancelVoice('Voice recording cancelled.');
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&recordSession)cancelVoice('Voice recording cancelled.');});
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelVoice();});
window.addEventListener('pagehide',()=>cancelVoice());
$('mediaFile').onchange=()=>{const file=$('mediaFile').files[0];$('mediaFile').value='';$('mediaDialog').close();if(file)void uploadAttachment(file);};
async function sendText(text,clearDraft=true){
 text=String(text||'').trim();
 if(recordSession||locked||!activeChat||!connected||sending||(!admin&&(visitorBlocked||visitorLocalBlocked()||!visitorLoaded))||!text||text.length>1000)return;
 const target=activeChat,first=isFirstMessage(target),input=$('message');stopTyping();lastInteraction=Date.now();
 sending=true;syncSend();
 try{
  await writeChatMessage(target,text);
  if(clearDraft&&activeChat===target&&input.value.trim()===text)input.value='';
  info(admin?'Message sent.':privacy);
  maybePromptName(target,first);
 }catch(error){info('Could not send: '+error.message,true);}
 finally{sending=false;syncSend();}
}
$('messageForm').addEventListener('submit',event=>{event.preventDefault();void sendText($('message').value);});
function openSettings(){if(locked)return;$('newChat').hidden=admin;$('settingsLockNow').hidden=!pinRecord;$('settingsDialog').showModal();}
$('settingsOpen').onclick=()=>openAppDrawer();
$('settingsClose').onclick=()=>$('settingsDialog').close();
$('themeSelect').onchange=()=>{appearance.theme=$('themeSelect').value;saveAppearance();};
$('wallpaperSelect').onchange=()=>{appearance.wallpaper=$('wallpaperSelect').value;saveAppearance();};
$('searchOpen').onclick=()=>fromDialog($('chatMenu'),()=>{$('chatSearchBox').hidden=!$('chatSearchBox').hidden;if(!$('chatSearchBox').hidden)$('chatSearch').focus();else{chatQuery='';$('chatSearch').value='';renderMessages(currentMessages);}});
$('chatSearch').oninput=()=>{chatQuery=$('chatSearch').value.trim().toLowerCase();renderMessages(currentMessages);};
$('inboxSearch').oninput=()=>{inboxQuery=$('inboxSearch').value.trim().toLowerCase();renderList();};
let activeEmojiGroup=0;
function closePickers(){ $('emojiPanel').hidden=true;$('attachMenu').hidden=true;$('gifOpen').setAttribute('aria-expanded','false');$('emojiOpen').setAttribute('aria-expanded','false'); }
function togglePicker(id,button){const wasOpen=!$(id).hidden;closePickers();if(!wasOpen){$(id).hidden=false;$(button).setAttribute('aria-expanded','true');}}
function drawEmojis(){
 const query=$('emojiSearch').value.trim().toLowerCase();
 const groups=query?emojiGroups:[emojiGroups[activeEmojiGroup]];
 $('emojiGrid').replaceChildren();
 for(const group of groups){
  const entries=group.items.split('|').filter(item=>!query||item.toLowerCase().includes(query));if(!entries.length)continue;
  const heading=document.createElement('h3');heading.textContent=group.name;$('emojiGrid').append(heading);
  const grid=document.createElement('div');grid.className='emoji-items';
  for(const entry of entries){const [emoji,...words]=entry.split(' ');const btn=document.createElement('button');btn.type='button';btn.textContent=emoji;btn.title=words.join(' ');btn.setAttribute('aria-label',words.join(' '));
   btn.onclick=()=>{const box=$('message');const start=box.selectionStart,end=box.selectionEnd;if(box.value.length+emoji.length-(end-start)<=1000){box.setRangeText(emoji,start,end,'end');box.focus();}closePickers();};grid.append(btn);}
  $('emojiGrid').append(grid);
 }
 if(!$('emojiGrid').children.length){const p=document.createElement('p');p.textContent='No matching emoji.';$('emojiGrid').append(p);}
 document.querySelectorAll('#emojiCategories button').forEach((button,index)=>button.setAttribute('aria-pressed',String(!query&&index===activeEmojiGroup)));
}
for(const [index,group] of emojiGroups.entries()){
 const button=document.createElement('button');button.type='button';button.textContent=group.icon;button.title=group.name;button.setAttribute('aria-label',group.name);
 button.onclick=()=>{activeEmojiGroup=index;$('emojiSearch').value='';drawEmojis();};$('emojiCategories').append(button);
}
$('emojiSearch').oninput=drawEmojis;
$('emojiOpen').onclick=()=>{togglePicker('emojiPanel','emojiOpen');if(!$('emojiPanel').hidden)drawEmojis();};
$('emojiClose').onclick=closePickers;
$('emojiGif').onclick=()=>openMedia();
$('gifOpen').onclick=()=>togglePicker('attachMenu','gifOpen');
document.querySelectorAll('#attachMenu [data-accept]').forEach(button=>button.onclick=()=>{closePickers();$('quickFile').accept=button.dataset.accept;$('quickFile').click();});
$('cameraAttach').onclick=()=>{closePickers();$('cameraFile').click();};
for(const id of ['quickFile','cameraFile'])$(id).onchange=()=>{const file=$(id).files[0];$(id).value='';if(file)void uploadAttachment(file);};
function openMedia(){closePickers();$('mediaError').textContent='';$('mediaUrl').value='';$('mediaDialog').showModal();}
$('linkAttach').onclick=()=>openMedia();
document.addEventListener('pointerdown',event=>{if(!event.target.closest('.composer-zone'))closePickers();});
document.addEventListener('keydown',event=>{if(event.key==='Escape')closePickers();});
$('mediaClose').onclick=()=>$('mediaDialog').close();
$('mediaInsert').onclick=()=>{const url=safeLink($('mediaUrl').value);if(!url||url.href.length>1000){$('mediaError').textContent='Enter a valid HTTPS link (up to 1000 characters).';return;}if($('message').value.trim()&&!confirm('Replace your draft with this link?'))return;$('message').value=url.href;$('mediaDialog').close();$('message').focus();};
$('newChat').onclick=async()=>{
  if(admin||!auth||sending||!confirm('Start a new chat? You will lose access to the old conversation in this browser. Its stored messages will remain with the owner.'))return;
  $('settingsDialog').close();stopTyping();resetSearch();$('message').value='';visitorLoaded=false;syncSend();empty('Starting new chat…');
  try{await signOut(auth);}catch(error){info(error.message,true);}
};
$('blockChat').onclick=async()=>{
  $('chatMenu').close();
  if(locked||!activeChat)return;
  if(!admin){
    const target=activeChat,blocked=visitorLocalBlocked(target);
    if(!confirm(blocked?'Unblock replies on this browser? Hidden replies may become visible.':'Block new replies and alerts on this browser? The owner can still send messages to the server.'))return;
    const next={...localBlocks};if(blocked)delete next[target];else next[target]=Date.now();
    try{writeLocal(localBlockKey,next);localBlocks=next;stopTyping();renderMessages(currentMessages);syncSend();info(visitorBlocked?'This chat is blocked by the owner.':blocked?'Replies unblocked.':'Replies blocked locally in this browser.',visitorBlocked||!blocked);}catch{info('Could not save local block.',true);}return;
  }
  const target=activeChat,blocked=chats[target]?.blocked===true;
  if(!confirm(blocked?'Unblock this chat?':'Block this conversation from sending more messages?'))return;
  try{await set(ref(db,'chats/'+target+'/blocked'),!blocked);info(blocked?'Chat unblocked.':'Chat blocked.');}catch(error){info('Could not update chat: '+error.message,true);}
};

/* Settings are local to this browser and role; no credentials are sent to the server. */
function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}}
const roleKey='meet-hamid-'+(admin?'owner':'visitor')+'-';
const localBlockKey=roleKey+'local-block-v1';
let localBlocks=readLocal(localBlockKey,{});
function visitorLocalBlocked(id=activeChat){return !admin&&!!id&&!!localBlocks[id];}
const notificationKey=roleKey+'notifications-v2', clearKey=roleKey+'history-v2', pinKey=roleKey+'pin-v2';
let notificationPrefs={enabled:admin&&typeof Notification!=='undefined'&&Notification.permission==='granted',sound:'chime',...readLocal(notificationKey,{})};
let cleared=readLocal(clearKey,{}), pinRecord=readLocal(pinKey,null), locked=false, pinBusy=false, unlockFailures=0, retryAt=0;
let visitorReceived=new Set(), visitorInitialized=false, soundContext;
function writeLocal(key,value){localStorage.setItem(key,JSON.stringify(value));}
function visibleEntries(messages,id){const cut=cleared[id],blockTime=visitorLocalBlocked(id)?localBlocks[id]:0;return sorted(messages).filter(([key,m])=>(!cut||m.createdAt>cut.time||(m.createdAt===cut.time&&key>cut.key))&&(!blockTime||m.sender!=='admin'||m.createdAt<blockTime));}
function clearChatHistory(){
  if(locked||!activeChat)return;
  const target=activeChat, latest=sorted(currentMessages).filter(([key,m])=>!cleared[target]||m.createdAt>cleared[target].time||(m.createdAt===cleared[target].time&&key>cleared[target].key)).at(-1);
  if(!latest){info('No chat history to clear.');return;}
  if(!confirm('Clear chat history on this browser only? The other person will keep their messages.'))return;
  const next={...cleared,[target]:{key:latest[0],time:latest[1].createdAt}};
  try{writeLocal(clearKey,next);cleared=next;}catch{info('Could not save history settings on this browser.',true);return;}
  resetSearch();renderMessages(currentMessages);
  if(admin){markRead(target);refreshUnread();renderList();}
  info('Chat history cleared on this browser.');
}
function prepareSound(){
  try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;if(!soundContext)soundContext=new AC();if(soundContext.state==='suspended')void soundContext.resume().catch(()=>{});}catch{}
}
// Original short notification melodies; frequencies in Hz, onset and duration in seconds.
const soundLibrary={
  chime:[[660,0,.19],[880,.13,.22]],
  ping:[[740,0,.20]],
  breeze:[[523.25,0,.18],[659.25,.12,.22],[783.99,.24,.30]],
  bell:[[1046.50,0,.32],[1318.51,.11,.40]],
  sunrise:[[392,0,.15],[523.25,.14,.17],[659.25,.28,.18],[783.99,.42,.30]],
  heartbeat:[[220,0,.12],[330,.15,.14],[220,.45,.12],[330,.60,.20]],
  sweet:[[659.25,0,.22],[587.33,.17,.23],[523.25,.34,.32]],
  together:[[392,0,.30],[523.25,0,.30],[440,.31,.32],[659.25,.31,.32]],
  moonlight:[[440,0,.26],[523.25,.20,.24],[659.25,.40,.30],[523.25,.65,.38]],
  loveletter:[[523.25,0,.16],[659.25,.15,.16],[698.46,.30,.19],[659.25,.49,.18],[783.99,.65,.34]]
};
let activeSoundNodes=[];
function stopSound(){
  for(const node of activeSoundNodes)try{node.stop();}catch{}
  activeSoundNodes=[];
}
function playSound(sound=notificationPrefs.sound){
  stopSound();
  if(sound==='off'||!soundContext||soundContext.state!=='running')return false;
  try{
    const notes=soundLibrary[sound]||soundLibrary.chime;
    const start=soundContext.currentTime+.015;
    for(const [frequency,delay,duration] of notes){
      const o=soundContext.createOscillator(),g=soundContext.createGain(),t=start+delay;
      o.type='sine';o.frequency.value=frequency;
      g.gain.setValueAtTime(.0001,t);
      g.gain.exponentialRampToValueAtTime(.09,t+Math.min(.035,duration/3));
      g.gain.exponentialRampToValueAtTime(.0001,t+duration);
      o.connect(g).connect(soundContext.destination);
      activeSoundNodes.push(o);
      o.onended=()=>{o.disconnect();g.disconnect();activeSoundNodes=activeSoundNodes.filter(n=>n!==o);};
      o.start(t);o.stop(t+duration+.01);
    }
    return true;
  }catch{return false;}
}
document.addEventListener('pointerdown',prepareSound,{passive:true});
document.addEventListener('keydown',prepareSound);
async function notifyIncoming(chatId){
  if(!notificationPrefs.enabled||visitorLocalBlocked(chatId))return;
  playSound(chatSoundFor(chatId));
  if(document.hidden||locked||!document.hasFocus())await showOwnerNotification();
}
function saveNotificationPrefs(){try{writeLocal(notificationKey,notificationPrefs);}catch{}}
function openNotifications(){
  $('notificationEnabled').checked=notificationPrefs.enabled;
  $('notificationSound').value=notificationPrefs.sound;
  $('notificationNote').textContent='Alerts require an open, connected page and browser permission. Sound may require a tap first.';
  $('notificationDialog').showModal();
}
$('notificationClose').onclick=()=>$('notificationDialog').close();
$('notificationEnabled').onchange=async()=>{
  notificationPrefs.enabled=$('notificationEnabled').checked;saveNotificationPrefs();
  if(!notificationPrefs.enabled){$('notificationNote').textContent='Notifications are off.';return;}
  prepareSound();
  let permission='unsupported';
  try{if(typeof Notification!=='undefined')permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();}catch{}
  $('notificationNote').textContent=permission==='granted'?'Notifications enabled.':'Browser alerts unavailable or blocked; in-page sound can still work.';
};
$('notificationSound').onchange=()=>{stopSound();notificationPrefs.sound=$('notificationSound').value;saveNotificationPrefs();prepareSound();};
$('soundPreview').onclick=async()=>{prepareSound();if(soundContext?.state==='suspended')try{await soundContext.resume();}catch{}const played=playSound();$('notificationNote').textContent=played?'Playing selected sound.':notificationPrefs.sound==='off'?'Silent selected.':'Sound unavailable; tap again.';};
$('notificationTest').onclick=async()=>{
  prepareSound();
  if(soundContext?.state==='suspended')try{await soundContext.resume();}catch{}
  const sounded=playSound(), sent=await showOwnerNotification(true);
  $('notificationNote').textContent=(sent?'Test notification sent.':'Browser notification unavailable. ') +(sounded?' Sound played.':notificationPrefs.sound==='off'?' Sound is silent.':' Sound unavailable; tap again.');
};
function fromDialog(source,action){if(source.open)source.close();action();}
function openAppDrawer(){
 if(locked)return;
 $('drawerSignOut').hidden=!admin||auth?.currentUser?.uid!==adminUid;
 $('drawerInbox').hidden=!admin||auth?.currentUser?.uid!==adminUid||!activeChat;
 $('aboutRole').textContent=admin?'Your private owner inbox. Messages and attachments are stored online and are not end-to-end encrypted.':'Return in the same browser for replies. Messages and attachments are stored online and are not end-to-end encrypted.';
 if(!$('visitorDrawer').open)$('visitorDrawer').showModal();
}
$('visitorMenuOpen').onclick=openAppDrawer;
$('chatMoreOpen').onclick=()=>{if(locked||!activeChat)return;$('searchActionLabel').textContent=$('chatSearchBox').hidden?'Search messages':'Close search';$('chatMenu').showModal();};
$('chatMenuClose').onclick=()=>$('chatMenu').close();
$('chatMenu').addEventListener('click',e=>{if(e.target===$('chatMenu')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
$('drawerInbox').onclick=()=>fromDialog($('visitorDrawer'),returnToInbox);
$('chatClear').onclick=()=>fromDialog($('chatMenu'),clearChatHistory);
$('settingsLockNow').onclick=()=>fromDialog($('settingsDialog'),lockChat);
$('drawerSignOut').onclick=()=>fromDialog($('visitorDrawer'),()=>{if(admin&&auth?.currentUser?.uid===adminUid)signOut(auth).catch(fail);});
$('drawerClose').onclick=()=>$('visitorDrawer').close();
$('visitorDrawer').onclick=e=>{if(e.target===$('visitorDrawer')){const b=e.target.getBoundingClientRect();if(e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)e.target.close();}};
function openChatPreferences(mode='both'){
 if(locked||!activeChat)return;
 settingsTarget=activeChat;
 const selected=chatPreference(settingsTarget);
 $('chatPreferencesTitle').textContent=displayName(settingsTarget)+(mode==='sound'?' · Sound':mode==='wallpaper'?' · Wallpaper':' · Settings');
 $('chatWallpaper').value=selected.wallpaper||'default';
 $('chatTone').value=selected.sound||'default';
 $('chatPreferencesNote').textContent='';
 $('chatWallpaperLabel').hidden=mode==='sound';$('chatWallPreview').hidden=mode==='sound';$('chatToneLabel').hidden=mode==='wallpaper';$('chatTonePreview').hidden=mode==='wallpaper';
 $('chatPreferencesReset').hidden=mode!=='both';
 updateChatLookPreview();
 $('chatPreferencesDialog').showModal();
}
function updateChatLookPreview(){
 const choice=$('chatWallpaper').value;
 $('chatWallPreview').dataset.wallpaper=choice==='default'?appearance.wallpaper:choice;
}
$('chatWallpaperOpen').onclick=()=>fromDialog($('chatMenu'),()=>openChatPreferences('wallpaper'));
$('chatSoundOpen').onclick=()=>fromDialog($('chatMenu'),()=>openChatPreferences('sound'));
$('chatPreferencesClose').onclick=()=>{stopSound();$('chatPreferencesDialog').close();};
$('chatPreferencesDialog').addEventListener('close',stopSound);
$('chatWallpaper').onchange=updateChatLookPreview;
$('chatTone').onchange=stopSound;
$('chatTonePreview').onclick=async()=>{
 const value=$('chatTone').value==='default'?notificationPrefs.sound:$('chatTone').value;
 prepareSound();if(soundContext?.state==='suspended')try{await soundContext.resume();}catch{}
 const played=playSound(value);$('chatPreferencesNote').textContent=played?'Playing selected sound.':value==='off'?'Silent selected.':'Sound unavailable; tap again.';
};
function saveChatPreferences(reset=false){
 if(locked||!settingsTarget||settingsTarget!==activeChat){$('chatPreferencesNote').textContent='Select this conversation again.';return;}
 const entry={};
 const wallpaper=$('chatWallpaper').value,tone=$('chatTone').value;
 if(!reset&&wallpaper!=='default'&&Array.from($('wallpaperSelect').options,o=>o.value).includes(wallpaper))entry.wallpaper=wallpaper;
 if(!reset&&tone!=='default'&&(tone==='off'||Object.hasOwn(soundLibrary,tone)))entry.sound=tone;
 const next={...conversationPrefs};
 if(Object.keys(entry).length)next[settingsTarget]=entry;else delete next[settingsTarget];
 try{writeLocal(chatPrefsKey,next);conversationPrefs=next;applyAppearance();$('chatPreferencesDialog').close();info(reset?'Chat settings reset.':'Chat settings saved.');}
 catch{$('chatPreferencesNote').textContent='Could not save on this browser.';}
}
$('chatPreferencesSave').onclick=()=>saveChatPreferences();
$('chatPreferencesReset').onclick=()=>saveChatPreferences(true);
$('drawerSettings').onclick=()=>fromDialog($('visitorDrawer'),openSettings);
$('drawerAbout').onclick=()=>{const p=$('aboutContent');p.hidden=!p.hidden;$('drawerAbout').setAttribute('aria-expanded',String(!p.hidden));};
$('settingsNotifications').onclick=()=>fromDialog($('settingsDialog'),openNotifications);
function openPinSettings(){
 if(locked)return;
 const exists=!!pinRecord;$('oldPinLabel').hidden=!exists;$('oldPin').required=exists;$('pinRemove').hidden=!exists;
 $('pinSetupForm').reset();$('pinNote').textContent='';$('pinSettings').showModal();
}
$('settingsPin').onclick=()=>fromDialog($('settingsDialog'),openPinSettings);
$('pinClose').onclick=()=>{if(!pinBusy)$('pinSettings').close();};
function hex(bytes){return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
async function hashPin(pin,salt){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
 const bytes=Uint8Array.from(salt.match(/../g),b=>parseInt(b,16));
 return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes,iterations:210000,hash:'SHA-256'},key,256)));
}
async function correctPin(value){return !!pinRecord&&await hashPin(value,pinRecord.salt)===pinRecord.hash;}
function pinControls(busy){pinBusy=busy;for(const id of ['pinSave','pinRemove','unlockButton'])$(id).disabled=busy;}
$('pinSetupForm').onsubmit=async e=>{
 e.preventDefault();if(pinBusy)return;
 const value=$('newPin').value;if(!/^[0-9]{4,6}$/.test(value)||value!==$('confirmPin').value){$('pinNote').textContent='Enter matching 4–6 digit PINs.';return;}
 pinControls(true);
 try{
  if(pinRecord&&!await correctPin($('oldPin').value))throw new Error('Current PIN is incorrect.');
  const salt=hex(crypto.getRandomValues(new Uint8Array(16))),hash=await hashPin(value,salt),next={salt,hash};
  writeLocal(pinKey,next);pinRecord=next;$('pinSetupForm').reset();$('pinSettings').close();info('PIN lock enabled.');
  if(document.hidden)lockChat();
 }catch(error){$('pinNote').textContent=error.message;}finally{pinControls(false);}
};
$('pinRemove').onclick=async()=>{
 if(pinBusy||!pinRecord)return;pinControls(true);
 try{if(!await correctPin($('oldPin').value))throw new Error('Enter your current PIN to remove the lock.');localStorage.removeItem(pinKey);pinRecord=null;$('pinSetupForm').reset();$('pinSettings').close();info('PIN lock removed.');}
 catch(error){$('pinNote').textContent=error.message;}finally{pinControls(false);}
};
function lockChat(){
 cancelVoice();
 if(!pinRecord||locked)return;
 locked=true;document.title='Meet Hamid — Locked';stopTyping();closePickers();
 document.documentElement.classList.add('chat-locked');
 document.querySelectorAll('dialog[open]').forEach(d=>{if(d.id!=='lockScreen')d.close();});
 $('unlockPin').value='';$('unlockNote').textContent='Your chat is hidden until you unlock it.';
 if(!$('lockScreen').open)$('lockScreen').showModal();
 syncSend();
}
$('lockScreen').addEventListener('cancel',e=>e.preventDefault());
$('unlockForm').onsubmit=async e=>{
 e.preventDefault();if(pinBusy)return;
 if(Date.now()<retryAt){$('unlockNote').textContent='Too many attempts. Wait '+Math.ceil((retryAt-Date.now())/1000)+' seconds.';return;}
 pinControls(true);
 try{
  if(!await correctPin($('unlockPin').value)){unlockFailures++;if(unlockFailures>=5){retryAt=Date.now()+30000;unlockFailures=0;}$('unlockNote').textContent='Incorrect PIN.';$('unlockPin').value='';return;}
  unlockFailures=0;retryAt=0;locked=false;$('unlockPin').value='';$('lockScreen').close();document.documentElement.classList.remove('chat-locked');syncSend();if(admin){if(activeChat)markRead(activeChat);refreshUnread();renderList();}else document.title='Meet Hamid — Private messages';void markSeen();
 }catch{$('unlockNote').textContent='Could not verify PIN.';}finally{pinControls(false);}
};
window.addEventListener('pagehide',()=>{if(pinRecord)lockChat();});
window.addEventListener('storage',event=>{if(event.key===pinKey&&event.newValue){pinRecord=readLocal(pinKey,null);if(pinRecord)lockChat();}});
if(pinRecord)lockChat();
start().catch(fail);

