import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
const owner='iIYqqToEVncE2kpbVyQYOqDzZHo1';
const firebaseKey='AIzaSyDEyLriuoTyWlkZcLpI8QtvCgSjSW-mALY';
const origin='https://hamid9000.github.io';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type, apikey','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json'}});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 if(req.headers.get('origin')&&req.headers.get('origin')!==origin)return reply({error:'Access denied'},403);
 const token=req.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
 if(!token||token.length>10000)return reply({error:'Sign in required'},401);
 try{
  const verified=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+firebaseKey,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})});
  if(!verified.ok)return reply({error:'Invalid session'},401);
  const user=(await verified.json()).users?.[0];
  if(!user||user.disabled||!user.localId)return reply({error:'Invalid session'},401);
  const uid=user.localId;
  if(Number(req.headers.get('content-length')||0)>4096)return reply({error:'Request too large'},413);
  const data=await req.json();
  async function avatars(rows:any[]){
   const paths=rows.filter(row=>row.avatar_id).map(row=>row.chat_id+'/'+row.avatar_id);
   const urls=new Map<string,string>();
   for(let i=0;i<paths.length;i+=100){
    const {data:signed}=await db.storage.from('chat-media').createSignedUrls(paths.slice(i,i+100),120);
    for(const item of signed||[]){if(item.path&&item.signedUrl)urls.set(item.path,item.signedUrl);}
   }
   return rows.map(row=>({chat_id:row.chat_id,title:row.title,avatar_id:row.avatar_id,avatar_url:urls.get(row.chat_id+'/'+row.avatar_id)||null}));
  }
  if(data.action==='list'){
   if(uid!==owner)return reply({error:'Owner access required'},403);
   const {data:rows,error}=await db.from('chat_shared_titles').select('chat_id,title,avatar_id').order('chat_id').limit(10000);
   return error?reply({error:'Could not load titles'},503):reply({titles:await avatars(rows||[])});
  }
  const chat=String(data.chatId||'');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(chat)||chat===owner||(uid!==owner&&uid!==chat))return reply({error:'Chat access denied'},403);
  if(data.action==='get'){
   const {data:row,error}=await db.from('chat_shared_titles').select('*').eq('chat_id',chat).maybeSingle();
   if(error)return reply({error:'Could not load title'},503);
   if(!row)return reply({title:null,avatar_id:null,avatar_url:null,seen:0,seen_id:'',typing_until:0});
   const [publicRow]=await avatars([row]);
   return reply({...publicRow,seen:uid===owner?row.visitor_seen:row.admin_seen,seen_id:uid===owner?row.visitor_seen_id:row.admin_seen_id,typing_until:uid===owner?row.visitor_typing_until:row.admin_typing_until});
  }
  if(['save','avatar','presence'].includes(data.action)){
   const check=await fetch('https://meet-hamid-default-rtdb.asia-southeast1.firebasedatabase.app/chats/'+encodeURIComponent(chat)+'/blocked.json?auth='+encodeURIComponent(token));
   if(!check.ok||(uid!==owner&&(await check.json())===true))return reply({error:'Chat access denied'},403);
  }
  if(data.action==='presence'){
   const now=Date.now(),seen=Number(data.seen||0),id=String(data.seenId||'');
   if(!Number.isSafeInteger(seen)||seen<0||seen>now+60000||!(/^[A-Za-z0-9_-]{0,128}$/.test(id)))return reply({error:'Invalid receipt'},400);
   const typing=data.typing===true?now+11000:data.typing===false?0:-1;
   const {error}=await db.rpc('update_chat_presence',{p_chat:chat,p_owner:uid===owner,p_seen:seen,p_id:id,p_typing:typing});
   return error?reply({error:'Could not update chat status'},503):reply({ok:true});
  }
  if(data.action==='avatar'){
   const id=String(data.avatarId||'');
   if(id){
    if(!/^[a-f0-9-]{36}$/i.test(id))return reply({error:'Invalid profile image'},400);
    const {data:media,error}=await db.from('chat_media').select('mime,uploader_uid').eq('id',id).eq('chat_id',chat).maybeSingle();
    if(error||!media||media.uploader_uid!==uid||!['image/jpeg','image/png','image/webp'].includes(media.mime))return reply({error:'Invalid profile image'},400);
   }
   const {error}=await db.from('chat_shared_titles').upsert({chat_id:chat,avatar_id:id||null,updated_at:new Date().toISOString()});
   return error?reply({error:'Could not save profile image'},503):reply({ok:true});
  }
  if(data.action==='save'){
   const title=String(data.title||'').trim();
   if(!title||title.length>60)return reply({error:'Enter a title up to 60 characters'},400);
   const {error}=await db.from('chat_shared_titles').upsert({chat_id:chat,title,updated_at:new Date().toISOString()});
   return error?reply({error:'Could not save title'},503):reply({title});
  }
  return reply({error:'Invalid action'},400);
 }catch{return reply({error:'Title service unavailable'},503);}
});