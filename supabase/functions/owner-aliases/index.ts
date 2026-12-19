import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
const firebaseKey='AIzaSyDEyLriuoTyWlkZcLpI8QtvCgSjSW-mALY';
const owner='iIYqqToEVncE2kpbVyQYOqDzZHo1';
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
  if(!user||user.disabled||user.localId!==owner)return reply({error:'Owner access required'},403);
  if(Number(req.headers.get('content-length')||0)>4096)return reply({error:'Request too large'},413);
  const data=await req.json();
  if(data.action==='list'){
   const {data:rows,error}=await db.from('chat_owner_aliases').select('chat_id,nickname').order('chat_id').limit(10000);
   return error?reply({error:'Could not load names'},503):reply({aliases:rows});
  }
  const chat=String(data.chatId||'');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(chat)||chat===owner)return reply({error:'Invalid chat'},400);
  if(data.action==='save'){
   const nickname=String(data.nickname||'').trim();
   if(!nickname||nickname.length>60)return reply({error:'Enter a name up to 60 characters'},400);
   const check=await fetch('https://meet-hamid-default-rtdb.asia-southeast1.firebasedatabase.app/chats/'+encodeURIComponent(chat)+'/name.json?auth='+encodeURIComponent(token));
   if(!check.ok)return reply({error:'Chat access denied'},403);
   const {error}=await db.from('chat_owner_aliases').upsert({chat_id:chat,nickname,updated_at:new Date().toISOString()});
   return error?reply({error:'Could not save name'},503):reply({ok:true});
  }
  if(data.action==='clear'){
   const {error}=await db.from('chat_owner_aliases').delete().eq('chat_id',chat);
   return error?reply({error:'Could not remove name'},503):reply({ok:true});
  }
  return reply({error:'Invalid action'},400);
 }catch{return reply({error:'Name service unavailable'},503);}
});