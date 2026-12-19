import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const firebaseKey = 'AIzaSyDEyLriuoTyWlkZcLpI8QtvCgSjSW-mALY';
const firebaseDB = 'https://meet-hamid-default-rtdb.asia-southeast1.firebasedatabase.app';
const adminUid = 'iIYqqToEVncE2kpbVyQYOqDzZHo1';
const origin = 'https://hamid9000.github.io';
const headers = {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, content-type, apikey','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const bucket = 'chat-media';
const max = 5*1024*1024;
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json'}});
const validId=(v:string)=>/^[A-Za-z0-9_-]{1,128}$/.test(v);
const validUUID=(v:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
function sniff(bytes:Uint8Array,name:string,mime:string):string|null {
 const ascii=(i:number,n:number)=>String.fromCharCode(...bytes.slice(i,i+n));
 const prefix=(...p:number[])=>p.every((v,i)=>bytes[i]===v);
 if(prefix(255,216,255))return 'image/jpeg';
 if(prefix(137,80,78,71,13,10,26,10))return 'image/png';
 if(ascii(0,4)==='RIFF'&&ascii(8,4)==='WEBP')return 'image/webp';
 if(['GIF87a','GIF89a'].includes(ascii(0,6)))return 'image/gif';
 if(ascii(0,5)==='%PDF-')return 'application/pdf';
 if(prefix(80,75,3,4)){
   if(/\.docx$/i.test(name))return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
   if(/\.xlsx$/i.test(name))return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
   if(/\.pptx$/i.test(name))return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
 }
 if(mime.startsWith('audio/')){
   if(prefix(26,69,223,163))return 'audio/webm';
   if(ascii(0,4)==='OggS')return 'audio/ogg';
   if(ascii(4,4)==='ftyp')return 'audio/mp4';
   if(ascii(0,4)==='RIFF'&&ascii(8,4)==='WAVE')return 'audio/wav';
   if(ascii(0,3)==='ID3'||(bytes[0]===255 && (bytes[1]&224)===224))return 'audio/mpeg';
 }
 if(/\.txt$/i.test(name)&&!bytes.includes(0)){
   try{new TextDecoder('utf-8',{fatal:true}).decode(bytes);return 'text/plain';}catch{}
 }
 return null;
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 if(req.headers.get('origin')&&req.headers.get('origin')!==origin)return reply({error:'Origin not allowed'},403);
 const token=req.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
 if(!token||token.length>10000)return reply({error:'Sign in required'},401);
 try{
   const verify=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+firebaseKey,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})});
   if(!verify.ok)return reply({error:'Invalid session'},401);
   const user=(await verify.json()).users?.[0];
   const uid=user?.localId;
   if(!uid||user.disabled)return reply({error:'Invalid session'},401);
   const contentLength=Number(req.headers.get('content-length')||0);
   if(contentLength>max+65536)return reply({error:'Maximum file size is 5 MB'},413);
   const form=await req.formData();
   const chat=String(form.get('chatId')||'');
   const action=String(form.get('action')||'');
   if(!validId(chat)||(uid!==adminUid&&uid!==chat)||chat===adminUid)return reply({error:'Access denied'},403);
   if(action==='upload'){
     // RTDB applies the existing chat access rules and returns the block flag.
     const check=await fetch(firebaseDB+'/chats/'+encodeURIComponent(chat)+'/blocked.json?auth='+encodeURIComponent(token));
     if(!check.ok)return reply({error:'Chat access denied'},403);
     if(uid!==adminUid&&(await check.json())===true)return reply({error:'Chat is blocked'},403);
     const file=form.get('file');
     if(!(file instanceof File)||file.size<1||file.size>max)return reply({error:'Choose a file up to 5 MB'},400);
     const name=file.name.replace(/[\x00-\x1f\x7f/\\]/g,'_').slice(0,150)||'attachment';
     const bytes=new Uint8Array(await file.arrayBuffer());
     const mime=sniff(bytes,name,file.type);
     if(!mime)return reply({error:'Unsupported file format'},415);
     const id=crypto.randomUUID();
     const {data:reserved,error:reservationError}=await db.rpc('reserve_chat_media',{p_id:id,p_chat:chat,p_uploader:uid,p_name:name,p_mime:mime,p_size:file.size});
     if(reservationError)return reply({error:'Storage is temporarily unavailable'},503);
     if(!reserved)return reply({error:'Chat storage or upload limit reached'},429);
     const {error}=await db.storage.from(bucket).upload(chat+'/'+id,bytes,{contentType:mime,upsert:false});
     if(error){await db.from('chat_media').delete().eq('id',id);return reply({error:'Upload failed'},503);}
     return reply({id,name,mime});
   }
   const id=String(form.get('id')||'');
   if(!validUUID(id))return reply({error:'Invalid attachment'},400);
   const {data:row,error}=await db.from('chat_media').select('chat_id,uploader_uid,file_name,mime').eq('id',id).eq('chat_id',chat).maybeSingle();
   if(error)return reply({error:'Storage unavailable'},503);
   if(!row)return reply({error:'Attachment not found'},404);
   if(action==='delete'){
     if(row.uploader_uid!==uid)return reply({error:'Access denied'},403);
     const {error:removeError}=await db.storage.from(bucket).remove([chat+'/'+id]);
     if(removeError)return reply({error:'Could not remove file'},503);
     const {error:rowError}=await db.from('chat_media').delete().eq('id',id);
     return rowError?reply({error:'Could not remove file metadata'},503):reply({ok:true});
   }
   if(action!=='view'&&action!=='download')return reply({error:'Invalid action'},400);
   const inline=action==='view'&&(row.mime.startsWith('image/')||row.mime.startsWith('audio/'));
   const {data,error:signError}=await db.storage.from(bucket).createSignedUrl(chat+'/'+id,120,inline?{}:{download:row.file_name});
   if(signError||!data)return reply({error:'Could not open attachment'},503);
   return reply({url:data.signedUrl,mime:row.mime,name:row.file_name,inline});
 }catch{return reply({error:'Attachment service unavailable'},503);}
});