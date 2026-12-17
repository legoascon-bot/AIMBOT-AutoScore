'use strict';
// Signaling and scores travel via private room API; media travels directly between peers.
let onlineRoom=null;
window.onlineRoom=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function api(action,data={},method='POST'){
 const r=await fetch('/api/'+action,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});let result;
 try{result=await r.json();}catch{throw Error('Service de salon indisponible.');}
 if(!r.ok)throw Error(result.error||'Impossible de joindre le salon.');return result;
}
class Room {
 constructor(info,role){
  Object.assign(this,{code:info.code,token:info.token,role,rev:info.revision,joined:!!info.joined,pc:null,pending:false,polling:false,closed:false,shareVideo:false,mic:null,localStream:new MediaStream(),remoteStream:new MediaStream(),offerSent:false,answerSent:false,answerApplied:false,signalBusy:false});
  window.onlineRoom=onlineRoom=this;applyRemoteGame(info.game,true);if(stream){this.shareVideo=true;$("videoToggle").textContent="Caméra ON";}
  $('onlineEntry').hidden=true;$('roomControls').hidden=false;$('roomCode').textContent=this.code;$('roomBadge').textContent='SALON PRIVÉ';$('onlineStatus').textContent=this.joined?'Adversaire connecté':'En attente de l’adversaire…';
  $('remoteVideo').srcObject=this.remoteStream;
  this.poll();this.interval=setInterval(()=>this.poll(),1200);
 }
 auth(){return {code:this.code,token:this.token};}
 canPlay(){return this.joined&&game.active===this.role;}
 async sendGame(){
  if(this.closed)return;this.latest=JSON.parse(JSON.stringify(game));
  if(this.pending)return;this.pending=true;
  try{while(this.latest){const snapshot=this.latest;this.latest=null;const r=await api('game',{...this.auth(),game:snapshot,revision:this.rev});this.rev=r.revision;}}
  catch(e){$('onlineStatus').textContent='Synchronisation interrompue : '+e.message;this.latest=null;}
  finally{this.pending=false;}
 }
 async poll(){
  if(this.polling||this.closed)return;this.polling=true;try{
   const r=await api('poll',this.auth());if(this.closed)return;
   if(r.revision>this.rev&&!this.pending){this.rev=r.revision;applyRemoteGame(r.game);}
   if(r.joined&&!this.joined){this.joined=true;renderGame();updateControls();}
   $('onlineStatus').textContent=this.joined?(game.active===this.role?'À toi de jouer':'Tour adverse'):'En attente de l’adversaire…';
   if(r.joined&&!this.signalBusy){if(this.role===0&&!this.offerSent)this.offer();if(this.role===1&&r.offer&&!this.answerSent)this.answer(r.offer);if(this.role===0&&r.answer&&this.pc&&!this.answerApplied){this.answerApplied=true;this.pc.setRemoteDescription(r.answer).catch(e=>this.mediaError(e));}}
  }catch(e){if(!this.closed)$('onlineStatus').textContent='Connexion au salon interrompue : '+e.message;}finally{this.polling=false;}
 }
 mediaError(e){$('mediaStatus').textContent='Connexion vidéo non établie : '+e.message+' Les scores restent synchronisés.';}
 setupPeer(){
  if(this.pc)return this.pc;if(!window.RTCPeerConnection)throw Error('WebRTC non disponible sur ce navigateur.');
  const pc=this.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]});
  pc.ontrack=({track})=>{this.remoteStream.addTrack(track);if(track.kind==='video'){track.onunmute=()=>$('remoteHint').hidden=true;track.onmute=()=>$('remoteHint').hidden=false;}
   const v=$('remoteVideo');v.play().catch(()=>{$('mediaStatus').textContent='Touche la vidéo adverse pour activer le son.';});};
  pc.onconnectionstatechange=()=>{const state=pc.connectionState;if(state==='connected')$('mediaStatus').textContent='Audio et vidéo connectés';else if(state==='failed'||state==='disconnected')$('mediaStatus').textContent='La connexion directe ne fonctionne pas sur ce réseau. Les scores restent synchronisés.';else $('mediaStatus').textContent='Connexion audio/vidéo en cours…';};
  return pc;
 }
 async waitIce(){const pc=this.pc;if(pc.iceGatheringState==='complete')return;await Promise.race([new Promise(resolve=>{const check=()=>{if(pc.iceGatheringState==='complete'){pc.removeEventListener('icegatheringstatechange',check);resolve();}};pc.addEventListener('icegatheringstatechange',check);}),sleep(9000)]);}
 async offer(){
  this.signalBusy=true;$('mediaStatus').textContent='Connexion audio/vidéo…';try{const pc=this.setupPeer();pc.addTransceiver('video',{direction:'sendrecv'});pc.addTransceiver('audio',{direction:'sendrecv'});await this.replaceTracks();await pc.setLocalDescription(await pc.createOffer());await this.waitIce();await api('signal',{...this.auth(),description:pc.localDescription.toJSON()});this.offerSent=true;}
  catch(e){this.mediaError(e);this.offerSent=true;}finally{this.signalBusy=false;}
 }
 async answer(desc){
  this.signalBusy=true;$('mediaStatus').textContent='Connexion audio/vidéo…';try{const pc=this.setupPeer();await pc.setRemoteDescription(desc);for(const t of pc.getTransceivers())t.direction='sendrecv';await this.replaceTracks();await pc.setLocalDescription(await pc.createAnswer());await this.waitIce();await api('signal',{...this.auth(),description:pc.localDescription.toJSON()});this.answerSent=true;}
  catch(e){this.mediaError(e);this.answerSent=true;}finally{this.signalBusy=false;}
 }
 async replaceTracks(){
  if(!this.pc)return;for(const tr of this.pc.getTransceivers()){
   const kind=tr.receiver.track.kind,track=kind==='video'?(this.shareVideo?stream?.getVideoTracks()[0]:null):this.mic;
   await tr.sender.replaceTrack(track||null);
  }
 }
 cameraChanged(){this.replaceTracks().catch(e=>this.mediaError(e));}
 async toggleMic(){
  if(this.mic){this.mic.stop();this.mic=null;$('micToggle').textContent='Micro OFF';await this.replaceTracks();return;}
  try{const s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});this.mic=s.getAudioTracks()[0];$('micToggle').textContent='Micro ON';await this.replaceTracks();}
  catch(e){this.mediaError(e);}
 }
 async toggleVideo(){
  if(this.shareVideo){this.shareVideo=false;await this.replaceTracks();$('videoToggle').textContent='Caméra OFF';return;}
  if(!stream&&!await startCamera())return;this.shareVideo=true;await this.replaceTracks();$('videoToggle').textContent='Caméra ON';
 }
 close(){this.closed=true;clearInterval(this.interval);if(this.mic)this.mic.stop();this.pc?.close();$('remoteVideo').srcObject=null;$('remoteHint').hidden=false;$('roomControls').hidden=true;$('onlineEntry').hidden=false;$('roomBadge').textContent='HORS LIGNE';$('onlineStatus').textContent='Crée un salon et partage son code avec ton adversaire.';$('micToggle').textContent='Micro OFF';$('videoToggle').textContent='Caméra OFF';window.onlineRoom=onlineRoom=null;newGame('501',['Solo'],true);}
}
$('createRoom').onclick=async()=>{try{$('createRoom').disabled=true;$('joinRoom').disabled=true;$('onlineStatus').textContent='Création du salon…';newGame('501',['Joueur 1','Joueur 2'],true);const r=await api('create',{game});new Room(r,0);}catch(e){$('onlineStatus').textContent=e.message;}finally{$('createRoom').disabled=false;$('joinRoom').disabled=false;}};
$('joinRoom').onclick=async()=>{try{$('createRoom').disabled=true;$('joinRoom').disabled=true;const code=$('roomInput').value.trim().toUpperCase();if(!code)throw Error('Saisis le code du salon.');$('onlineStatus').textContent='Connexion au salon…';const r=await api('join',{code});new Room(r,1);}catch(e){$('onlineStatus').textContent=e.message;}finally{$('createRoom').disabled=false;$('joinRoom').disabled=false;}};
$('copyCode').onclick=async()=>{try{await navigator.clipboard.writeText(onlineRoom.code);$('copyCode').textContent='Copié !';setTimeout(()=>$('copyCode').textContent='Copier',1800);}catch{$('onlineStatus').textContent='Code du salon : '+onlineRoom.code;}};
$('micToggle').onclick=()=>onlineRoom?.toggleMic();$('videoToggle').onclick=()=>onlineRoom?.toggleVideo();$('leaveRoom').onclick=()=>onlineRoom?.close();$('remoteVideo').onclick=()=>$('remoteVideo').play().catch(()=>{});$('remoteHint').onclick=()=>$('remoteVideo').play().catch(()=>{});
window.addEventListener('pagehide',()=>{onlineRoom?.pc?.close();onlineRoom?.mic?.stop();});
