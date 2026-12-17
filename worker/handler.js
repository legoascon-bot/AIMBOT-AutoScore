const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const duration=12*60*60*1000;
const rand=(bytes)=>Array.from(crypto.getRandomValues(new Uint8Array(bytes)),b=>b.toString(16).padStart(2,'0')).join('');
const roomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b%32]).join('');
async function handler(request,env){
 const url=new URL(request.url);
 if(!url.pathname.startsWith('/api/')){
  const path=url.pathname==='/'?'/index.html':url.pathname, asset=ASSETS[path];
  if(!asset)return new Response('Introuvable',{status:404});
  return new Response(asset.body,{headers:{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Permissions-Policy':'camera=(self), microphone=(self)'}});
 }
 if(request.method!=='POST')return json({error:'Méthode non autorisée'},405);
 if(!env.DB)return json({error:'Service de salon non disponible'},503);
 const db=env.DB;
 try{
  const raw=await request.text();if(raw.length>120000)return json({error:'Requête trop volumineuse'},413);
  const x=JSON.parse(raw),action=url.pathname.slice(5);
  if(action==='create'){
   const game=JSON.stringify(x.game);if(!game||game.length>20000||!Array.isArray(x.game?.players)||x.game.players.length!==2)return json({error:'Configuration invalide'},400);
   const code=roomCode(),token=rand(24);
   await db.prepare('DELETE FROM rooms WHERE created < ?').bind(Date.now()-duration).run();
   await db.prepare('INSERT INTO rooms (code,host_token,created,game) VALUES (?,?,?,?)').bind(code,token,Date.now(),game).run();
   return json({code,token,game:x.game,revision:0,joined:false});
  }
  if(typeof x.code!=='string'||!/^[A-Z2-9]{8}$/.test(x.code))return json({error:'Code de salon invalide'},400);
  const room=await db.prepare('SELECT * FROM rooms WHERE code = ? AND created > ?').bind(x.code,Date.now()-duration).first();
  if(!room)return json({error:'Salon introuvable ou expiré'},404);
  if(action==='join'){
   if(room.guest_token)return json({error:'Ce salon est déjà complet'},409);
   const token=rand(24);const result=await db.prepare('UPDATE rooms SET guest_token = ? WHERE code = ? AND guest_token IS NULL').bind(token,x.code).run();
   if(result.meta.changes!==1)return json({error:'Ce salon est déjà complet'},409);
   return json({code:x.code,token,game:JSON.parse(room.game),revision:room.revision,joined:true});
  }
  const role=typeof x.token==='string'&&x.token===room.host_token?0:typeof x.token==='string'&&x.token===room.guest_token?1:-1;
  if(role<0)return json({error:'Accès au salon refusé'},403);
  if(action==='poll')return json({game:JSON.parse(room.game),revision:room.revision,joined:!!room.guest_token,offer:room.offer?JSON.parse(room.offer):null,answer:room.answer?JSON.parse(room.answer):null});
  if(action==='signal'){
   const d=x.description;if(typeof d?.sdp!=='string'||d.sdp.length>90000||d.type!==(role===0?'offer':'answer'))return json({error:'Signal invalide'},400);
   const query=role===0?'UPDATE rooms SET offer = ? WHERE code = ?':'UPDATE rooms SET answer = ? WHERE code = ?';
   await db.prepare(query).bind(JSON.stringify(d),x.code).run();return json({ok:true});
  }
  if(action==='game'){
   const game=JSON.stringify(x.game);if(!game||game.length>30000||!Array.isArray(x.game?.players)||x.game.players.length!==2||![0,1].includes(x.game.active))return json({error:'État de partie invalide'},400);
   if(x.revision!==room.revision)return json({error:'Partie modifiée, réessaie'},409);
   if(JSON.parse(room.game).active!==role&&role!==0)return json({error:'Ce n’est pas à ton tour'},403);
   const result=await db.prepare('UPDATE rooms SET game=?, revision=revision+1 WHERE code=? AND revision=?').bind(game,x.code,x.revision).run();
   if(result.meta.changes!==1)return json({error:'Partie modifiée, réessaie'},409);return json({revision:x.revision+1});
  }
  return json({error:'Action inconnue'},404);
 }catch(e){return json({error:'Le service du salon est temporairement indisponible.'},500);}
}
export default {fetch:handler};
