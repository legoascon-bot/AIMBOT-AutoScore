'use strict';
const $=id=>document.getElementById(id);
const video=$('video'),canvas=$('board'),ctx=canvas.getContext('2d'),viewport=$('viewport'),frameView=$('frameView');
const capture=document.createElement('canvas'),cap=capture.getContext('2d',{willReadFrequently:true});
let stream=null,mode='idle',facing='environment',points=[],H=null,invH=null,baseline=null,emptyFrame=null,prevFrame=null,mask=null,maskCount=0,candidate=null,manual=false,stable=0,awaitClear=false,clearStable=0,processing=false,acceptedMarkers=[],lastCheck=0,lastCal=0,calFit=null,calFrame=null,awaitEmpty=false,noiseFloor=16,lastPresent=0,largeStable=0,landmarks=[],lastShift={dx:0,dy:0},stableMasks=[],wakeLock=null,orientationVerified=false,captureMax=1000;
let tipDirection=null,poseLost=false,forceScan=false,prevDiff=null,lastProcessedVideoTime=-1,waitAfterHit=0,wireCount=0,impactMemory=[],tipPrior={ratio:.135,spread:.055,count:0,precise:0,lateral:0};
const learning=loadLearning(),impactBuffer=new StableImpactBuffer(3);
let profileKey='default',viewPrior={ratio:.135,spread:.055,count:0};
let trainingTurn=[],repointIndex=null;
function saveTipLearning(found,score,p=null){
 if(!H||!emptyFrame)return;
 if(storeCorrection(learning,profileKey,found,H,score,emptyFrame,p))tipPrior=learnedTipPrior(learning,profileKey,viewPrior);
}
let wireReference=null,lastWireCheck=0,calibrationPrecise=false;
let calibrationWorker=null,calibrationId=0,calPending=false,calAttempts=0,calStart=0,assistPoints=[],calHint=null,fitMethod='standard';
let zoom=1,cropCenter={x:.5,y:.5},zoomTimer=null,gesture=null,pointerAim=null;
const ASSIST_LABELS=WIRE_LABELS;
const dartAI=new LocalDartAI(),detailAI=new LocalDartAI(1280);
let detailRetryAfter=0;
async function inferDetail(raw,crop){
 if(detailAI.busy||performance.now()<detailRetryAfter||navigator.deviceMemory<=2||navigator.connection?.saveData)return null;
 let timer;
 try{
  // Limit waiting for the optional model. Never queue another invocation
  // while a previous request is still working, even after timeout.
  return await Promise.race([detailAI.infer(raw,null,crop),new Promise(resolve=>{
   timer=setTimeout(()=>resolve(null),detailAI.runner?1200:2200);
  })]);
 }catch{detailRetryAfter=performance.now()+60000;return null;}
 finally{clearTimeout(timer);}
}
let aiPending=false,aiLast=0,aiCalTried=false,aiRetryAfter=0;
function aiLabel(){return dartAI.state==='ready'?'IA locale':dartAI.state==='loading'?'IA chargement':dartAI.state==='error'?'IA hors ligne':'IA en attente';}
function warmAI(){if(dartAI.state==='ready'||dartAI.state==='loading')return;dartAI.load().then(()=>{if(stream)updateControls();}).catch(()=>{if(stream)updateControls();});updateControls();}
function inferWithDeadline(frame,inv=null,crop=null){let timer;return Promise.race([dartAI.infer(frame,inv,crop),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Analyse IA trop longue')),9000);})]).finally(()=>clearTimeout(timer));}
function rawNeuralFrame(fallback,pose,frameId){
 try{
  const r=currentCrop(),s=Math.min(1,1920/Math.max(r.w,r.h)),c=document.createElement('canvas');c.width=Math.round(r.w*s);c.height=Math.round(r.h*s);
  const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(video,r.x,r.y,r.w,r.h,0,0,c.width,c.height);
  const native=x.getImageData(0,0,c.width,c.height);
  // Check that the high-resolution exposure still shows the same scene.
  // Never apply old pose coordinates to a new throw or camera movement.
  const small=document.createElement('canvas');small.width=fallback.width;small.height=fallback.height;const q=small.getContext('2d',{willReadFrequently:true});q.drawImage(c,0,0,small.width,small.height);
  const f=q.getImageData(0,0,small.width,small.height),check=frameDiff(f.data,fallback.data,30,mask);
  if(check.count>Math.max(90,maskCount*.009))return {raw:fallback,pose,frameId};
  return {raw:native,pose,frameId};
 }catch{return {raw:fallback,pose,frameId};}
}
async function tuneCamera(track){
 try{
  const caps=track?.getCapabilities?.()||{},advanced={};
  if(Array.isArray(caps.focusMode)&&caps.focusMode.includes('continuous'))advanced.focusMode='continuous';
  if(Array.isArray(caps.exposureMode)&&caps.exposureMode.includes('continuous'))advanced.exposureMode='continuous';
  if(Array.isArray(caps.whiteBalanceMode)&&caps.whiteBalanceMode.includes('continuous'))advanced.whiteBalanceMode='continuous';
  if(Object.keys(advanced).length)await track.applyConstraints({advanced:[advanced]});
 }catch{/* Unsupported settings must never prevent camera access. */}
}

function makeGame(names=['Solo']){return {matchId:typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2),announcement:null,mode:'501',initial:501,doubleOut:true,players:names.map(name=>({name,remaining:501,darts:0,points:0,best:0})),active:0,turn:[],turnStart:501,history:[],finished:false,bust:false,leg:1};}
let game=makeGame(),gameEpoch=0;
const announcer=new ScoreAnnouncer($('voiceToggle'));
$('voiceToggle').onclick=()=>announcer.toggle();
document.addEventListener('click',e=>{if(e.target instanceof Element&&!e.target.closest('#voiceToggle'))announcer.prime();},true);
function announceVisit(forced=false){const event=visitVoiceEvent(game,forced);if(event){game.announcement=event;announcer.observe(event,window.onlineRoom?.role??null);}}
function setMessage(title,body){if($('message').querySelector('b').textContent!==title)$('message').querySelector('b').textContent=title;if($('message').querySelector('span').textContent!==body)$('message').querySelector('span').textContent=body;}
function status(txt,type='idle'){const el=$('cameraStatus');if(el.textContent.trim()===txt)return;el.replaceChildren();const dot=document.createElement('i');dot.className='dot '+type;el.append(dot,document.createTextNode(' '+txt));}
function allowAction(){return !window.onlineRoom||window.onlineRoom.canPlay();}
function publishGame(){gameEpoch++;renderGame();updateControls();window.onlineRoom?.sendGame();}
function note(txt){$('turnTip').textContent=txt;}
function newGame(initial,names,doubleOut){
 announcer.reset();game=makeGame(names);impactMemory=[];trainingTurn=[];repointIndex=null;candidate=null;hideCandidate();acceptedMarkers=[];awaitClear=false;manual=false;stable=0;stableMasks=[];impactBuffer.clear();prevDiff=null;clearStable=0;
 if(H&&emptyFrame){awaitEmpty=true;baseline=emptyFrame;setMessage('Cible vide','Retire les fléchettes avant de reprendre.');}else if(stream)calibration();
 publishGame();draw();
}
function renderGame(){
 const p=game.players[game.active],total=game.turn.reduce((sum,d)=>sum+d.value,0),play=allowAction();
 $('activeName').textContent=game.players.length===1?'501 SOLO':(window.onlineRoom&&game.active===window.onlineRoom.role?'À TOI':p.name.toUpperCase());
 $('remaining').textContent=p.remaining;$('remainingLabel').textContent=game.finished?'PARTIE GAGNÉE':game.bust?'BUST · VOLÉE ANNULÉE':'POINTS RESTANTS';
 $('players').hidden=game.players.length<2;$('players').replaceChildren(...game.players.map((p,i)=>{const a=document.createElement('div');a.className='player'+(i===game.active?' active':'');const name=document.createElement('span');name.textContent=window.onlineRoom?(i===window.onlineRoom.role?'Toi':'Adversaire'):p.name;const b=document.createElement('b');b.textContent=p.remaining;a.append(name,b);return a;}));
 $('visitTotal').textContent=(game.bust?'Bust · ':'')+total+' pts';
 $('darts').replaceChildren(...[0,1,2].map(i=>{const el=document.createElement('button');const d=game.turn[i];el.className='dart '+(d?'hit':'empty');el.type='button';el.disabled=!play||(!d&&(i!==game.turn.length||game.bust||game.finished));el.setAttribute('aria-label',d?'Corriger '+d.label:'Saisir une fléchette');el.onclick=()=>openEdit(i);const b=document.createElement('strong');b.textContent=d?.label||'—';const s=document.createElement('span');s.textContent=d?d.value+' pts':'Flèche '+(i+1);el.append(b,s);return el;}));
 $('miss').disabled=!play||game.turn.length>=3||game.bust||game.finished||!!candidate;
 $('next').disabled=!play||!game.turn.length||game.finished;$('next').textContent='Volée suivante';
 $('newGame').disabled=!!window.onlineRoom&&window.onlineRoom.role===1;
 note(!play?(window.onlineRoom&&!window.onlineRoom.joined?'En attente de ton adversaire…':'Tour adverse'):game.finished?'Terminé !':awaitEmpty?'Retire tes fléchettes.':game.bust||game.turn.length===3?'Retire tes fléchettes.':'À toi de lancer.');
}
function recalc(){
 const p=game.players[game.active];game.bust=false;game.finished=false;let r=game.turnStart;
 for(const d of game.turn){r-=d.value;if(r<0||r===1||(r===0&&d.mult!==2)){game.bust=true;r=game.turnStart;break;}if(r===0){game.finished=true;break;}}p.remaining=r;
}
function record(d,point=null,found=null){
 if(!allowAction()||game.finished||game.bust||game.turn.length>=3)return false;
 impactMemory[game.turn.length]=found?{bodyPoint:found.bodyPoint,alternate:found.alternate,tipRatio:found.tipRatio,tipVisible:found.tipVisible,tipFrameWidth:found.tipFrameWidth,tipFrameHeight:found.tipFrameHeight,tipLateral:found.tipLateral}:null;game.turn.push({...d,point});acceptedMarkers=game.turn.filter(d=>d.point).map(d=>d.point);recalc();
 awaitClear=!game.finished&&(game.turn.length===3||game.bust);if(awaitClear){clearStable=0;setMessage('Volée terminée','Retire tes fléchettes. La volée suivante démarre automatiquement.');}
 if(game.finished)setMessage('501 terminé !','Tu peux recommencer une partie.');
 announceVisit();publishGame();draw();return true;
}
function nextTurn(forced=false){
 if(!allowAction()||!game.turn.length||game.finished)return;
 announceVisit(true);const p=game.players[game.active],total=game.bust?0:game.turn.reduce((sum,d)=>sum+d.value,0);
 p.darts+=game.turn.length;p.points+=total;p.best=Math.max(p.best,total);
 game.history.push({name:p.name,labels:game.turn.map(d=>d.label),total,bust:game.bust});game.history=game.history.slice(-60);
 game.active=(game.active+1)%game.players.length;game.turn=[];impactMemory=[];trainingTurn=[];repointIndex=null;game.turnStart=game.players[game.active].remaining;game.bust=false;acceptedMarkers=[];awaitClear=false;candidate=null;hideCandidate();manual=false;stable=0;stableMasks=[];impactBuffer.clear();prevDiff=null;clearStable=0;
 if(emptyFrame){baseline=emptyFrame;awaitEmpty=forced;prevFrame=emptyFrame;if(forced)setMessage('Retire les fléchettes','La détection reprend lorsque la cible est vide.');else setMessage('Prêt à lancer','La détection est automatique.');}
 publishGame();draw();
}
function applyRemoteGame(state,silent=false){
 gameEpoch++; if(game.matchId!==state.matchId)announcer.reset();game=state;announcer.observe(game.announcement,window.onlineRoom?.role??null,silent);impactMemory=[];trainingTurn=[];repointIndex=null;candidate=null;hideCandidate();acceptedMarkers=[];manual=false;stable=0;stableMasks=[];impactBuffer.clear();
 if(game.active===window.onlineRoom?.role&&emptyFrame){baseline=emptyFrame;awaitEmpty=true;clearStable=0;}
 renderGame();updateControls();draw();
}
function currentCrop(){
 return cropRect(video.videoWidth||640,video.videoHeight||480,zoom,cropCenter.x,cropCenter.y);
}
function resize(){
 const w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;
 const rect=currentCrop(),aspect=rect.w/rect.h,base=Math.min(w,h*aspect);let fw=base,cx=.5,cy=.5;
 // Additional display-only enlargement after calibration: analysis remains
 // based on the user-selected crop, and the same mapping is used by touches.
 if(invH&&stream&&['ready','orienting','assist-review'].includes(mode)){
  const edge=[];for(let i=0;i<32;i++){const a=i*Math.PI/16,p=transform(invH,[Math.sin(a)*1.32,-Math.cos(a)*1.32]);if(p)edge.push(p);}
  if(edge.length){const xs=edge.map(p=>p[0]),ys=edge.map(p=>p[1]),x0=Math.max(0,Math.min(...xs)),x1=Math.min(1,Math.max(...xs)),y0=Math.max(0,Math.min(...ys)),y1=Math.min(1,Math.max(...ys));
   fw=Math.min(base*2.7,w/Math.max(.12,x1-x0),h*aspect/Math.max(.12,y1-y0));cx=(x0+x1)/2;cy=(y0+y1)/2;
  }
 }
 const fh=fw/aspect,dpr=Math.min(devicePixelRatio||1,2,2400/Math.max(fw,fh)),scale=fw/rect.w;
 frameView.style.width=fw+'px';frameView.style.height=fh+'px';frameView.style.left=(w/2+fw*(.5-cx))+'px';frameView.style.top=(h/2+fh*(.5-cy))+'px';
 video.style.width=(video.videoWidth||640)*scale+'px';video.style.height=(video.videoHeight||480)*scale+'px';video.style.left=(-rect.x*scale)+'px';video.style.top=(-rect.y*scale)+'px';
 canvas.style.width=fw+'px';canvas.style.height=fh+'px';canvas.style.left='0px';canvas.style.top='0px';
 const cw=Math.round(fw*dpr),ch=Math.round(fh*dpr);if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch;}if(canvas.width&&canvas.height)draw();
}
function resetZoom(){
 zoom=1;cropCenter={x:.5,y:.5};$('zoom').value='1';$('zoomValue').value='1,00×';
}
function zoomState(){
 cancelCalWorker();clearTimeout(zoomTimer);mode='framing';points=[];H=null;invH=null;baseline=null;emptyFrame=null;prevFrame=null;candidate=null;hideCandidate();manual=false;acceptedMarkers=[];awaitEmpty=false;awaitClear=false;stable=0;lastShift={dx:0,dy:0};stableMasks=[];impactBuffer.clear();assistPoints=[];pointerAim=null;landmarks=[];
 status('Cadrage','warn');setMessage('Ajuste le zoom','Garde toute la cible visible. Glisse l’image pour la recentrer.');updateControls();resize();
 zoomTimer=setTimeout(()=>{if(stream&&mode==='framing')calibration();},750);
}
function setZoom(value){
 if(!stream||game.turn.length||candidate||awaitClear||awaitEmpty)return;const next=Math.max(1,Math.min(4,Number(value)||1));if(Math.abs(next-zoom)<.001)return;
 const assisting=mode==='assisting'||mode==='assist-review';zoom=next;$('zoom').value=String(zoom);$('zoomValue').value=zoom.toFixed(2).replace('.',',')+'×';if(assisting)beginAssist();else zoomState();
}
function boardXY(p){const q=posePoint(p,lastShift,Math.max(1,capture.width),Math.max(1,capture.height));return [q[0]*canvas.width,q[1]*canvas.height];}
function pathRing(r){ctx.beginPath();for(let i=0;i<=100;i++){const a=i/100*Math.PI*2,p=transform(invH,[Math.sin(a)*r,-Math.cos(a)*r]);if(!p)continue;const [x,y]=boardXY(p);i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();}
function marker(p,txt,color){const [x,y]=boardXY(p);ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();ctx.beginPath();ctx.moveTo(x-11,y);ctx.lineTo(x+11,y);ctx.moveTo(x,y-11);ctx.lineTo(x,y+11);ctx.stroke();ctx.font='bold 14px system-ui';ctx.fillStyle=color;ctx.fillText(txt,x+12,y-11);}
function draw(){
 if(!canvas.width)return;ctx.clearRect(0,0,canvas.width,canvas.height);ctx.lineWidth=1.5;
 if(invH){
  ctx.strokeStyle='#bef264b5';pathRing(1);const p=transform(invH,[0,0]);if(p)marker(p,'','#bef26470');
  if(mode==='ready'&&wireCount>=24){ctx.strokeStyle='#bef26432';ctx.lineWidth=1;for(const r of [99/170,107/170,162/170])pathRing(r);for(let i=0;i<20;i++){const t=(i+.5)*Math.PI/10;ctx.beginPath();for(let j=0;j<=24;j++){const r=15.9/170+(1-15.9/170)*j/24,p=transform(invH,boardPolar(r,t));if(p){const q=boardXY(p);j?ctx.lineTo(...q):ctx.moveTo(...q);}}ctx.stroke();}}
  if(mode==='orienting'||mode==='assist-review'){
   ctx.strokeStyle='#bef26485';for(const r of [99/170,107/170,162/170,15.9/170])pathRing(r);
   for(let i=0;i<20;i++){const a=(i+.5)*Math.PI/10,edge=transform(invH,[Math.sin(a),-Math.cos(a)]);if(!p||!edge)continue;const [x,y]=boardXY(edge),[cx,cy]=boardXY(p);ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(x,y);ctx.stroke();}
   if(mode==='assist-review'){for(let i=0;i<4;i++){const q=transform(invH,WIRE_POINTS[i]);if(q)marker(q,ASSIST_LABELS[i],'#fff');}}
  }
 }
 if(mode==='assisting'){
  assistPoints.forEach((p,i)=>marker(p,ASSIST_LABELS[i],'#fff'));
 }
 if(pointerAim&&(mode==='assisting'||mode==='ready')){
   const [x,y]=boardXY(pointerAim),size=Math.min(120,canvas.width*.38,canvas.height*.38),crop=currentCrop(),actual=posePoint(pointerAim,lastShift,Math.max(1,capture.width),Math.max(1,capture.height));
   if(size>24){const d=size/5,srcW=d/canvas.width*crop.w,srcH=d/canvas.height*crop.h;
    const dx=Math.max(3,Math.min(canvas.width-size-3,x-size/2)),dy=y>canvas.height/2?4:canvas.height-size-4;
    ctx.fillStyle='#111';ctx.fillRect(dx-2,dy-2,size+4,size+4);
    try{ctx.drawImage(video,crop.x+actual[0]*crop.w-srcW/2,crop.y+actual[1]*crop.h-srcH/2,srcW,srcH,dx,dy,size,size);}catch{}
    ctx.strokeStyle='#bef264';ctx.lineWidth=2;ctx.strokeRect(dx,dy,size,size);ctx.beginPath();ctx.moveTo(dx+size/2,dy+size*.25);ctx.lineTo(dx+size/2,dy+size*.75);ctx.moveTo(dx+size*.25,dy+size/2);ctx.lineTo(dx+size*.75,dy+size/2);ctx.stroke();
   }marker(pointerAim,'','#fff');
 }
 acceptedMarkers.forEach((p,i)=>marker(p,String(i+1),'#bef264'));
 if(candidate){if(candidate.found?.bodyPoint){const a=boardXY(candidate.found.bodyPoint),b=boardXY(candidate.point);ctx.strokeStyle='#fff9';ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();ctx.setLineDash([]);}marker(candidate.point,scorePoint(transform(H,candidate.point)).label,'#fff');}
}
function updateControls(){
 const live=!!stream,calibrated=!!H;
 $('switchCam').hidden=!live;$('stop').hidden=!live;$('calibrate').hidden=!live;
 $('calibrate').disabled=mode==='ready'&&(game.turn.length>0||!!candidate||awaitClear||awaitEmpty);
 $('calibrate').textContent=mode==='assist-review'?'Valider':mode==='assisting'?'Recommencer':mode==='ready'?'Recalibrer':'Auto';
 $('calHelp').hidden=!live||mode==='idle';$('calHelp').disabled=mode==='ready'&&(game.turn.length>0||!!candidate||awaitClear||awaitEmpty);
 $('calHelp').textContent=mode==='assisting'||mode==='assist-review'?'Annuler':'Manuel';
 $('zoomRow').hidden=!live;
 const zoomLocked=game.turn.length>0||!!candidate||awaitClear||awaitEmpty;
 $('zoom').disabled=zoomLocked;$('zoomReset').disabled=zoomLocked;$('zoomOut').disabled=zoomLocked||zoom<=1;$('zoomIn').disabled=zoomLocked||zoom>=4;
 $('manual').hidden=!live||!calibrated||mode!=='ready';
 $('manual').disabled=!allowAction()||(repointIndex===null&&(game.finished||game.bust||game.turn.length>=3||awaitEmpty||awaitClear||poseLost));$('manual').textContent=repointIndex!==null?'Annuler':'Pointer';
 $('scan').hidden=!live||!calibrated||mode!=='ready';$('scan').textContent=awaitEmpty||awaitClear?'Cible vide':'Scanner';$('scan').disabled=!!candidate||!allowAction()||game.finished||poseLost;
 if(live&&mode==='ready')status(poseLost?'Cible hors cadre':awaitClear||awaitEmpty?'Attente cible vide':(calibrationPrecise?'Cible suivie · ':'Calibration partielle · ')+aiLabel(),poseLost||!calibrationPrecise||dartAI.state==='error'?'warn':'active');
 renderMode();
}
function renderMode(){const online=!$('onlinePanel').hidden;$('onlineMode').classList.toggle('active',online);$('soloMode').classList.toggle('active',!online);$('onlineMode').setAttribute('aria-pressed',String(online));$('soloMode').setAttribute('aria-pressed',String(!online));}
function captureFrame(){
 if(!stream||video.readyState<2||!video.videoWidth)return null;
 const r=currentCrop(),scale=Math.min(1,captureMax/Math.max(r.w,r.h)),w=Math.round(r.w*scale),h=Math.round(r.h*scale);
 if(capture.width!==w||capture.height!==h){capture.width=w;capture.height=h;}
 cap.drawImage(video,r.x,r.y,r.w,r.h,0,0,w,h);return cap.getImageData(0,0,w,h);
}
function registeredCapture(){const f=captureFrame();if(!f||!landmarks.length)return f;let p=trackPose(f,landmarks,lastShift);if(p.quality<.53)return null;if(wireReference)p=correctWirePose(f,wireReference,invH,p);lastShift=p;return alignPose(f,p);}
async function keepAwake(){if(!stream||document.visibilityState!=='visible'||!navigator.wakeLock)return;try{wakeLock=await navigator.wakeLock.request('screen');}catch{}}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&stream)keepAwake();});
function stopCamera(){repointIndex=null;manual=false;clearTimeout(zoomTimer);cancelCalWorker();resetZoom();wakeLock?.release().catch(()=>{});wakeLock=null;landmarks=[];lastShift={dx:0,dy:0};stableMasks=[];impactBuffer.clear();
 lastProcessedVideoTime=-1;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;mode='idle';points=[];H=null;invH=null;baseline=null;emptyFrame=null;prevFrame=null;candidate=null;acceptedMarkers=[];hideCandidate();viewport.classList.remove('live');viewport.style.aspectRatio='4/3';$('intro').hidden=false;status('Caméra inactive');setMessage('Calibration automatique','La cible sera reconnue dès que la caméra est activée.');updateControls();resize();if(window.onlineRoom){window.onlineRoom.shareVideo=false;$('videoToggle').textContent='Caméra OFF';window.onlineRoom.cameraChanged();}
}
async function startCamera(){
 try{
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Ouvre le site dans Safari ou Chrome avec autorisation caméra.');
 $('start').disabled=true;setMessage('Connexion caméra','Autorise la caméra dans ton navigateur.');
 if(stream)stream.getTracks().forEach(t=>t.stop());
 resetZoom();lastProcessedVideoTime=-1;warmAI();stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:2560},height:{ideal:1440},frameRate:{ideal:30,max:30}},audio:false});
 await tuneCamera(stream.getVideoTracks()[0]);video.srcObject=stream;await video.play();viewport.classList.add('live');$('intro').hidden=true;resize();calibration();keepAwake();
 if(window.onlineRoom){window.onlineRoom.shareVideo=true;$('videoToggle').textContent='Caméra ON';window.onlineRoom.cameraChanged();}
 return true;
 }catch(e){if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;mode='idle';$('intro').hidden=false;status('Caméra indisponible','warn');setMessage('Accès à la caméra impossible',e.message+' Vérifie les autorisations du navigateur.');return false;}finally{$('start').disabled=false;updateControls();}
}
function calibration(){
 repointIndex=null;manual=false;
 clearTimeout(zoomTimer);cancelCalWorker();aiCalTried=false;calAttempts=0;calStart=performance.now();assistPoints=[];calHint=null;pointerAim=null;
 mode='calibrating';points=[];H=null;invH=null;baseline=null;emptyFrame=null;prevFrame=null;candidate=null;hideCandidate();manual=false;acceptedMarkers=[];awaitEmpty=false;awaitClear=false;stable=0;calFit=null;calFrame=null;lastCal=0;landmarks=[];lastShift={dx:0,dy:0};stableMasks=[];impactBuffer.clear();captureMax=900;
 setMessage('Recherche du bull et des anneaux…','Cible vide. Tu peux zoomer ou choisir Manuel.');status('Calibration automatique','warn');updateControls();resize();
}
function buildMask(w,h){const coarse=H.slice();mask=new Uint8Array(w*h);maskCount=0;for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=transform(coarse,[x/w,y/h]);if(p&&Math.hypot(...p)<1.65){mask[y*w+x]=1;maskCount++;}}}
function cancelCalWorker(){
 if(calibrationWorker){calibrationWorker.terminate();calibrationWorker=null;}
 calPending=false;calibrationId++;
}
function beginReady(fit=null){
 if(fit){points=fit.points;H=homography(points,CARDINALS);invH=homography(CARDINALS,points);}
 if(!H||!invH)return false;
 // Capture at native/high resolution after pose estimation. Coordinates from
 // pose are normalized, so they don't depend on the calibration resolution.
 captureMax=900;const f=captureFrame();if(!f)return false;
 const refined=denseWireFit(f,points);wireCount=refined?.count||0;if(refined){points=refined.points;H=homography(points,CARDINALS);invH=homography(CARDINALS,points);}
 const warp=localWireMap(f,invH);calibrationPrecise=!!(refined&&warp&&refined.error<=Math.max(1.1,Math.max(f.width,f.height)/430*1.25));if(warp){H.wireWarp=warp;invH.wireWarp=warp;invH.toImage=true;wireCount=Math.max(wireCount,warp.ringCount+warp.spokeCount);}
 viewPrior=realTipFallback(points,f);profileKey=calibrationProfile(points,f,facing,zoom,stream?.getVideoTracks?.()[0]?.getSettings?.().deviceId||'');tipPrior=learnedTipPrior(learning,profileKey,viewPrior);
 buildMask(f.width,f.height);noiseFloor=Math.max(16,Math.min(maskCount*.0007,22));
 lastPresent=0;largeStable=0;baseline=f;emptyFrame=f;prevFrame=f;landmarks=makeLandmarks(f,mask);wireReference=wirePoseReference(f,invH);lastWireCheck=0;if(wireCount>=24){for(const k of wireTrackingLandmarks(f,invH))if(!landmarks.some(l=>Math.hypot(l.x-k.x,l.y-k.y)<3))landmarks.push(k);}tipDirection=null;poseLost=false;prevDiff=null;lastShift={dx:0,dy:0};
 try{localStorage.setItem('aimbot-pose-v5',JSON.stringify({points,facing,zoom,cx:cropCenter.x,cy:cropCenter.y,aspect:f.width/f.height}));}catch{}
 mode='ready';calFit=null;calFrame=null;calHint=null;awaitEmpty=false;stable=0;stableMasks=[];impactBuffer.clear();
 status('Cible calibrée','active');setMessage('Prêt à lancer',calibrationPrecise?'IA locale · analyse multi-images.':'Repères incomplets : impacts à confirmer.');updateControls();resize();return true;
}
function failCalibration(reason='Ajuste le zoom ou touche Manuel pour les 4 repères.'){
 cancelCalWorker();mode='failed';status('Calibration à terminer','warn');setMessage('Cible non reconnue',reason);updateControls();resize();
}
function applyFit(fit,reference){
 if(mode!=='calibrating'||!stream)return;
 if(!fit){if(++calAttempts>=2){failCalibration();return;}captureMax=1150;setMessage('Analyse haute résolution…','Garde la cible entière et immobile.');return;}
 const current=captureFrame();if(!current||current.width!==reference.width||current.height!==reference.height)return;
 // Check that the actual scene did not move while the worker was fitting it.
 const candidateH=homography(fit.points,CARDINALS);
 if(!candidateH)return;
 const temp=new Uint8Array(current.width*current.height);let count=0;
 for(let y=0;y<current.height;y++)for(let x=0;x<current.width;x++){
  const p=transform(candidateH,[x/current.width,y/current.height]);if(p&&Math.hypot(...p)<1){temp[y*current.width+x]=1;count++;}
 }
 const lm=makeLandmarks(reference,temp),shift=estimateShift(current,lm),aligned=registerFrame(current,shift),diff=frameDiff(aligned.data,reference.data,32,temp);
 if(!count||diff.count>count*.045){if(++calAttempts>=2){failCalibration('La caméra bouge. Fixe-la puis touche Auto ou Manuel.');return;}setMessage('Cible trouvée','Garde la caméra immobile pour terminer.');return;}
 points=fit.points.map(([x,y])=>[x+shift.dx/current.width,y+shift.dy/current.height]);H=homography(points,CARDINALS);invH=homography(CARDINALS,points);orientationVerified=fit.numberVerified;fitMethod=fit.method;
 cancelCalWorker();
 if(orientationVerified){beginReady();return;}
 // Do not guess the sector orientation if OCR is ambiguous. One tap of the
 // 20 identifies the orientation without requiring a full manual calibration.
 mode='orienting';status('Cible trouvée','warn');setMessage('Confirme le 20','Touche le double 20 ou son numéro sur l’image.');updateControls();resize();
}
function tryCalibrate(now){
 if(now-calStart>18000){failCalibration('Analyse trop longue. Zoome ou utilise Manuel.');return;}if(calPending||now-lastCal<900)return;lastCal=now;const f=captureFrame();if(!f)return;
 const id=++calibrationId;calPending=true;
 if(!aiCalTried&&dartAI.state==='ready'&&!dartAI.busy){aiCalTried=true;dartAI.infer(f).then(pred=>{
  if(id!==calibrationId||mode!=='calibrating'||!stream)return;
  const fit=neuralBoardSeed(pred,f);if(fit){calPending=false;applyFit(fit,f);}
 }).catch(()=>{});}
 if(!calibrationWorker){
  try{calibrationWorker=new Worker('calibration-worker.js');}catch{}
 }
 if(calibrationWorker){
  calibrationWorker.onmessage=e=>{if(e.data.id!==calibrationId||mode!=='calibrating')return;calPending=false;applyFit(e.data.fit,f);};
  calibrationWorker.onerror=()=>failCalibration('Analyse automatique indisponible. Touche Manuel pour continuer.');
  // Keep the frame on the main thread for stability check; cloning ~2 MB
  // is preferable to locking up the game while fitting the board.
  let seed=null;try{const saved=JSON.parse(localStorage.getItem('aimbot-pose-v5')||'null');if(saved&&saved.facing===facing&&Math.abs(saved.zoom-zoom)<.02&&Math.hypot(saved.cx-cropCenter.x,saved.cy-cropCenter.y)<.01&&Math.abs(saved.aspect-f.width/f.height)<.02&&validCalibration(saved.points))seed=saved.points;}catch{}
  calibrationWorker.postMessage({id,frame:f,seed});
 }else{
  setTimeout(()=>{if(id!==calibrationId||mode!=='calibrating')return;let fit=null;try{fit=autoCalibrate(f)||autoCalibrate(f,{adaptive:true});}catch{}calPending=false;applyFit(fit,f);},30);
 }
}
function assistPrompt(){
 const n=ASSIST_LABELS[assistPoints.length];setMessage((assistPoints.length+1)+'/4 — Entre '+n,'Vise la jonction du fil radial et du bord extérieur du double. Maintiens pour agrandir.');
}
function beginAssist(){
 if(!stream)return;
 clearTimeout(zoomTimer);cancelCalWorker();assistPoints=[];H=null;invH=null;points=[];calHint=null;pointerAim=null;mode='assisting';captureMax=900;
 status('Calibration manuelle','warn');assistPrompt();updateControls();resize();
}
function addAssistPoint(p){
 assistPoints.push(p);
 if(assistPoints.length<4){assistPrompt();draw();return;}
 const card=wireCalibration(assistPoints);
 if(!card){assistPoints=[];setMessage('Points invalides — recommence','Ordre : 20/1, 6/10, 3/19, 11/14.');draw();return;}
 points=card;H=homography(points,CARDINALS);invH=homography(CARDINALS,points);orientationVerified=true;
 mode='assist-review';setMessage('Vérifie les anneaux','Si les traits suivent ta cible vide, touche Valider.');status('Vérification','warn');updateControls();resize();
}
function orientFromTap(p){
 const m=transform(H,p);if(!m||Math.hypot(...m)<.75)return;
 const angle=Math.atan2(m[0],-m[1]);const turn=Math.round(angle/(Math.PI/10))*Math.PI/10;
 const cs=Math.cos(turn),sn=Math.sin(turn);
 points=CARDINALS.map(([x,y])=>transform(invH,[x*cs-y*sn,x*sn+y*cs]));
 H=homography(points,CARDINALS);invH=homography(CARDINALS,points);orientationVerified=true;beginReady();
}
function propose(point,alternate=null,frame=null,found=null){
 // At a physical wire, give the player the real neighboring scoring sectors
 // rather than forcing them to place a point on a few screen pixels.
 if(found){
  const adjacent=physicalAlternatives(point,H,invH,3);
  if(adjacent.length>1){
   const axial=(found.options||[]).map(score=>({score,point:pointMatchingScore(found,H,score.label)})).filter(o=>o.point);
   const choices=[...(found.aiChoices||[]),...axial,...adjacent];
   found={...found,aiChoices:choices.filter((o,i)=>choices.findIndex(q=>q.score.label===o.score.label)===i),options:[...new Map([...adjacent.map(o=>o.score),...(found.options||[])].map(o=>[o.label,o])).values()]};
  }
 }
 candidate={point,alternate,frame,found,manualPoint:null,before:baseline,initialScore:scorePoint(transform(H,point)).label};manual=false;$('candidate').hidden=false;renderCandidate();
 setMessage(found?.learnedReview?'Pointe à vérifier':found?.aiReview?'IA + fils : à vérifier':found&&!found.tipVisible?'Pointe partiellement masquée':'Impact incertain','Vérifie la pointe et la zone proposée.');renderGame();draw();updateControls();
}
function renderCandidate(){
 if(!candidate)return;
 const d=scorePoint(transform(H,candidate.point));$('candidateScore').textContent=d.label+' · '+d.value+' pts';
 $('flip').hidden=!(candidate.found?.options?.length>1||candidate.found?.aiChoices?.length>1);
}
function hideCandidate(){$('candidate').hidden=true;}
function acceptCandidate(){
 if(!candidate)return;
 const d=scorePoint(transform(H,candidate.point)),p=candidate.point,frame=candidate.frame||registeredCapture(),found=candidate.found,manualPoint=candidate.manualPoint,before=candidate.before,initial=candidate.initialScore;candidate=null;hideCandidate();
 if(record(d,p,found)&&mode==='ready'&&frame){const ex=trainingExample(before,frame,points,initial,manualPoint,!!manualPoint,found,p,H);trainingTurn[game.turn.length-1]=ex;trainingConfirm(ex,d,manualPoint?'point':initial!==d.label?'zone corrigée':'score confirmé');if(found?.bodyPoint&&(manualPoint||initial!==d.label))saveTipLearning(found,d,manualPoint);rememberImpact(frame,found,p);if(!awaitClear&&!game.finished)setMessage('Prêt pour la prochaine fléchette','');}renderGame();updateControls();draw();
}
function ignoreCandidate(){const refused=candidate;candidate=null;hideCandidate();if(mode==='ready'){const f=refused?.frame||registeredCapture();if(f){baseline=refused?.found?.otherCount>0?blendAccepted(baseline,f,refused.found,Math.max(5,Math.round(f.width/100))):f;prevFrame=f;}stable=0;stableMasks=[];impactBuffer.clear();setMessage('Impact ignoré','Prêt pour le prochain lancer.');}renderGame();draw();updateControls();}
function sameScoreAtOffsets(point,frame,radius=2.5){const boardPoint=transform(H,point);if(scoringBoundaryMm(boardPoint)<1.5)return false;const d=scorePoint(boardPoint);for(const [x,y] of [[radius,0],[-radius,0],[0,radius],[0,-radius],[radius*.707,radius*.707],[radius*.707,-radius*.707],[-radius*.707,radius*.707],[-radius*.707,-radius*.707]])if(scorePoint(transform(H,[point[0]+x/frame.width,point[1]+y/frame.height])).label!==d.label)return false;return true;}
function rememberImpact(frame,found,p){
 if(trainingEnabled()&&game.turn.length&&!trainingTurn[game.turn.length-1]){
  const d=game.turn.at(-1);trainingTurn[game.turn.length-1]=trainingExample(baseline,frame,points,d.label,null,false,found,p,H);trainingConfirm(trainingTurn[game.turn.length-1],d,'automatique non vérifié');
 }
 if(found?.alternate){const alt=found.alternate,body=found.bodyPoint||p,dx=(alt[0]-body[0])*frame.width,dy=(alt[1]-body[1])*frame.height,n=Math.hypot(dx,dy);if(n>10){const v=[dx/n,dy/n];if(!tipDirection||tipDirection[0]*v[0]+tipDirection[1]*v[1]>.6)tipDirection=v;}}
 // Normally update the entire scene to prevent repeated scoring of a shaft
 // fragment; preserve other independent visible darts when clearly distinct.
 baseline=found?.otherCount>0?blendAccepted(baseline,frame,found,Math.max(5,Math.round(frame.width/100))):frame;
 prevFrame=frame;prevDiff=null;stable=0;stableMasks=[];impactBuffer.clear();waitAfterHit=performance.now()+350;
 lastPresent=foregroundDiff(frame,emptyFrame,mask,16,{local:Math.max(2,Math.round(Math.max(frame.width,frame.height)/215))}).count;
}
function autoRecord(found,frame,estimated=false){
 if(!estimated)found=estimateSteelTip(found,frame,baseline,H,tipPrior);
 const a=scorePoint(transform(H,found.point));
 const nearOld=game.turn.some(d=>d.point&&Math.hypot((d.point[0]-found.point[0])*frame.width,(d.point[1]-found.point[1])*frame.height)<4);
 if(calibrationPrecise&&lastShift.quality>=.68&&!nearOld&&!found.learnedReview&&!found.aiReview&&!found.temporalConflict&&found.temporalCount>=2&&found.tipVisible&&found.verified&&found.added>=Math.max(15,found.removed*1.1)&&sameScoreAtOffsets(found.point,frame,Math.max(3,Math.max(frame.width,frame.height)*.0045,Math.min(5,found.agreement)))){
  if(record(a,found.point,found)){rememberImpact(frame,found,found.point);if(!awaitClear&&!game.finished)setMessage(a.label+' · '+a.value+' points','Prêt pour la prochaine fléchette.');}
 }else {
  if(found.temporalConflict&&found.temporalAlternative){found.aiReview=true;found.aiChoices=[{point:found.point,score:scorePoint(transform(H,found.point))},{point:found.temporalAlternative,score:scorePoint(transform(H,found.temporalAlternative))}];}
  propose(found.point,found.alternate,frame,found);
 }
}
async function scoreWithAI(raw,frame,pose,diff,result,forced=false,buffer=null,freshSnapshot=null){

 const ref=baseline,geometry=H,match=game.matchId,turn=game.turn.length,runStream=stream,epoch=gameEpoch;
 const valid=()=>epoch===gameEpoch&&stream===runStream&&mode==='ready'&&H===geometry&&baseline===ref&&game.matchId===match&&game.turn.length===turn&&!candidate&&!manual&&repointIndex===null&&!awaitEmpty&&!awaitClear&&!game.finished&&!game.bust&&allowAction()&&!$('editDialog').open&&!poseLost;
 const original=result.found?(buffer?temporalGeometry(result,buffer,ref,emptyFrame,mask,H,maskCount,tipDirection,tipPrior):estimateSteelTip(result.found,frame,ref,H,tipPrior)):null;
 const ranked=rankImpactCandidates(result,frame,ref,H,tipPrior),found=mergeLearnedImpact(original,ranked,result,H,frame);
 if(dartAI.state==='error'||dartAI.state==='idle'||performance.now()<aiRetryAfter){
  if(found)autoRecord(found,frame,true);else if(forced)setMessage('Aucun nouvel impact','Tu peux pointer la pointe.');
  return;
 }
 if(dartAI.state==='loading'||dartAI.busy){if(found)autoRecord(found,frame,true);else if(forced)setMessage('IA en préparation','Tu peux pointer la pointe.');return;}
 aiPending=true;aiLast=performance.now();setMessage('Analyse IA…','Localisation de la pointe.');
 try{
  const fresh=freshSnapshot||{raw,pose,frameId:performance.now()},crops=neuralCrops(fresh.raw,invH,fresh.pose,frame.width,frame.height),pred=[];
  const first=await inferWithDeadline(fresh.raw,null,crops[0]);pred.push({...first,pose:fresh.pose,frameId:fresh.frameId});
  if(!valid())return;
  let neural=neuralEvidence(pred,pose,frame,H,diff,acceptedMarkers,original?found:null,invH);
  if(!neural.length||neural[0].confidence<.88||!found||!found.tipVisible||neural[0].score.label!==scorePoint(transform(H,found.point)).label){
   // A previous stable exposure is independent of the current sensor image.
   const second=buffer?.history?.find(x=>x.frameId!==fresh.frameId&&imagePoseDrift(x.pose,pose,frame.width,frame.height)<Math.max(3,frame.width*.008))||fresh;
   const secondCrops=neuralCrops(second.raw,invH,second.pose,frame.width,frame.height);
   const p2=await inferWithDeadline(second.raw,null,secondCrops[1]||aiCrop(second.raw));pred.push({...p2,pose:second.pose,frameId:second.frameId});
   if(!valid())return;
   neural=neuralEvidence(pred,pose,frame,H,diff,acceptedMarkers,original?found:null,invH);
  }
  const ai=neural[0];
  let detail=[];
  if(needsDetail(ai,found,H)){
   const extra=await inferDetail(fresh.raw,crops[0]);
   if(!valid())return;
   if(extra)detail=neuralEvidence([{...extra,pose:fresh.pose,frameId:fresh.frameId}],pose,frame,H,diff,acceptedMarkers,original?found:null,invH);
  }
  const choices=reviewTips(neural,detail,found,frame,H);
  const review=()=>{
   for(const score of found?.options||[]){
    if(choices.some(q=>q.score.label===score.label))continue;
    const point=pointMatchingScore(found,H,score.label);
    if(point)choices.push({point,score});
   }
   propose(choices[0].point,found?.alternate,frame,{
    ...found,point:choices[0].point,aiReview:true,verified:false,aiChoices:choices,options:choices.map(o=>o.score)
   });
  };
  if(!found){
   if(choices.length&&(ai?.confidence>=.55||ai?.agreement>=2||detail.some(d=>d.confidence>=.78)))review();
   else setMessage('Impact non identifié','Scanner ou pointer si nécessaire.');
   return;
  }
  if(!ai){if(choices.length>1)review();else autoRecord(found,frame,true);return;}
  const cvScore=scorePoint(transform(H,found.point)),unit=Math.max(.8,Math.max(frame.width,frame.height)/430);
  const agree=ai.score.label===cvScore.label;
  const strong=!ai.modelConflict&&(found.tipVisible&&ai.confidence>=.82||ai.frames>=2&&ai.confidence>=.60);
  const close=ai.geom<unit*7.5;
  const dissent=detail.some(d=>!d.nearOld&&d.confidence>=.78&&d.score.label!==ai.score.label&&
   Math.hypot((d.point[0]-ai.point[0])*frame.width,(d.point[1]-ai.point[1])*frame.height)<unit*5);
  if(dissent||ai.nearOld||ai.modelConflict||!agree&&(ai.confidence>=.5||ai.agreement>=2)){
   review();return;
  }
  if(agree&&strong&&close&&!ai.nearOld&&found.temporalCount>=2&&!found.learnedReview&&!found.temporalConflict&&calibrationPrecise&&lastShift.quality>=.68&&found.added>=Math.max(15,found.removed*1.1)&&sameScoreAtOffsets(ai.point,frame,unit*(ai.frames>=2?2.5:3.5))){
   const combined={...found,point:ai.point,aiConfidence:ai.confidence};
   if(record(ai.score,ai.point,combined)){rememberImpact(frame,combined,ai.point);if(!awaitClear&&!game.finished)setMessage(ai.score.label+' · '+ai.score.value+' points',ai.frames>=2?'IA confirmée sur plusieurs images.':'IA et fils concordants.');}
   return;
  }
  autoRecord(found,frame,true);
 }catch(e){if(valid()){aiRetryAfter=performance.now()+5000;dartAI.state=dartAI.runner?'ready':'error';dartAI.error=String(e?.message||e);updateControls();if(found)autoRecord(found,frame,true);else setMessage('IA indisponible','Détection par les fils ou pointage manuel.');}}
 finally{aiPending=false;}
}
function resumeEmpty(frame){
 clearStable=0;stableMasks=[];impactBuffer.clear();baseline=frame;emptyFrame=frame;prevFrame=frame;prevDiff=null;awaitEmpty=false;lastPresent=0;manual=false;
 if(awaitClear&&allowAction()&&!game.finished)nextTurn();else {awaitClear=false;if(allowAction())setMessage('Prêt à lancer','Détection automatique des impacts.');renderGame();updateControls();}
}
function processFrame(now){
 requestAnimationFrame(processFrame);if(now-lastCheck<190)return;lastCheck=now;
 if(mode==='calibrating'){tryCalibrate(now);return;}if(mode!=='ready'||!baseline||processing||$('editDialog').open)return;
 if(video.currentTime===lastProcessedVideoTime)return;
 const raw=captureFrame();if(!raw)return;lastProcessedVideoTime=video.currentTime;
 if(raw.width!==baseline.width||raw.height!==baseline.height){calibration();return;}
 processing=true;
 try{
  let pose=trackPose(raw,landmarks,lastShift);
  if(now-lastWireCheck>(imagePoseDrift(pose,lastShift,raw.width,raw.height)>1.3?580:1100)&&wireReference&&pose.quality>=.55){lastWireCheck=now;pose=correctWirePose(raw,wireReference,invH,pose);}
  if(pose.quality<.53){if(!poseLost){poseLost=true;gameEpoch++;setMessage('Cadrage perdu','Replace la cible entière dans le cadre. Le score est conservé.');updateControls();}return;}
  if(poseLost){poseLost=false;impactBuffer.clear();updateControls();if(!candidate)setMessage(awaitEmpty||awaitClear?'Retire les fléchettes':'Cible retrouvée','Détection automatique.');stable=0;prevDiff=null;}
  lastShift=pose;draw();
  if(candidate||manual||repointIndex!==null||aiPending||now<waitAfterHit)return;
  const frame=alignPose(raw,pose),local=Math.max(2,Math.min(4,Math.round(Math.max(frame.width,frame.height)/215)));
  const motion=frameDiff(frame.data,prevFrame.data,26,mask);prevFrame=frame;
  const stableScene=motion.count<Math.max(80,maskCount*.012);
  if(awaitClear||awaitEmpty){
   const diff=foregroundDiff(frame,emptyFrame,mask,16,{local});
   const clearLimit=clearSceneLimit(maskCount,lastPresent);
   if(diff.count<clearLimit&&stableScene)clearStable++;else clearStable=0;
   if(clearStable>=3)resumeEmpty(frame);
   return;
  }
  if(!allowAction()||game.finished||game.bust||game.turn.length>=3)return;
  const diff=foregroundDiff(frame,baseline,mask,16,{local});
  if(diff.count>maskCount*.17){stable=0;prevDiff=null;stableMasks=[];impactBuffer.clear();if(++largeStable>=3)setMessage('Garde la cible visible','Attends que la main ou le mouvement quitte l’image.');return;}largeStable=0;
  if(diff.count<Math.max(20,maskCount*.00016)&&!(forceScan&&diff.count>=8&&dartAI.state==='ready')){stable=0;stableMasks=[];impactBuffer.clear();prevDiff=null;if(forceScan){forceScan=false;setMessage('Aucun nouvel impact','Tu peux pointer la fléchette si nécessaire.');}return;}
  const overlap=prevDiff?maskOverlap(prevDiff,diff.mask):null;prevDiff=diff.mask;
  if(stableScene||overlap&&overlap.coverage>.68&&overlap.iou>.40){
   stable=impactBuffer.push(baseline,{raw,frame,diff,pose:{...pose},time:now,frameId:video.currentTime});stableMasks.push(diff.mask);if(stableMasks.length>3)stableMasks.shift();
  }else {stable=0;stableMasks=[];impactBuffer.clear();}
  if((!forceScan&&stable<3)||!stableScene&&stable<2)return;
  const forced=forceScan,observation=impactBuffer.result()||{raw,frame,diff,pose:{...pose},frameId:video.currentTime,history:[],temporalCount:1};
  const snapshot=dartAI.state==='ready'?rawNeuralFrame(raw,pose,observation.frameId):null;
  forceScan=false;stable=0;stableMasks=[];impactBuffer.clear();
  const result=analyzeImpact(observation.frame,baseline,emptyFrame,mask,H,maskCount,tipDirection,observation.diff);
  if(!result.found&&result.current.count<result.old.count*.60&&game.turn.some(d=>d.point)){baseline=frame;prevDiff=null;setMessage('Fléchette retirée','Corrige le score si nécessaire.');return;}
  if(result.found||tipPrior.realView&&result.eligible?.length||forced||dartAI.state==='ready'&&now-aiLast>1400)scoreWithAI(observation.raw,observation.frame,observation.pose,observation.diff,result,forced,observation,snapshot);
 }finally{processing=false;}
}
function pointFromEvent(e){
 const r=canvas.getBoundingClientRect();return posePoint([(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height],lastShift,Math.max(1,capture.width),Math.max(1,capture.height),true);
}
canvas.addEventListener('pointerdown',e=>{
 if(!stream)return;e.preventDefault();
 gesture={id:e.pointerId,x:e.clientX,y:e.clientY,start:{...cropCenter},crop:currentCrop(),moved:false,mode};
 try{canvas.setPointerCapture(e.pointerId);}catch{}
 if(mode==='assisting'||mode==='ready'&&(candidate||manual)){pointerAim=pointFromEvent(e);draw();}
});
canvas.addEventListener('pointermove',e=>{
 if(!gesture||gesture.id!==e.pointerId)return;const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
 if(gesture.mode==='assisting'||gesture.mode==='ready'&&(candidate||manual)){pointerAim=pointFromEvent(e);draw();return;}
 if(zoom<=1||!['calibrating','failed','framing'].includes(gesture.mode))return;
 if(Math.hypot(dx,dy)<5&&!gesture.moved)return;
 gesture.moved=true;
 const {crop}=gesture,r=canvas.getBoundingClientRect();
 const cx=gesture.start.x-dx/r.width*crop.w/video.videoWidth,cy=gesture.start.y-dy/r.height*crop.h/video.videoHeight;
 cropCenter={x:Math.max(crop.w/video.videoWidth/2,Math.min(1-crop.w/video.videoWidth/2,cx)),y:Math.max(crop.h/video.videoHeight/2,Math.min(1-crop.h/video.videoHeight/2,cy))};
 zoomState();clearTimeout(zoomTimer);
});
canvas.addEventListener('pointerup',e=>{
 if(!gesture)return;const g=gesture;gesture=null;
 if(g.moved){if(!game.turn.length)zoomState();return;}
 const p=pointFromEvent(e);pointerAim=null;
 if(mode==='assisting'){addAssistPoint(p);return;}
 if(mode==='orienting'){orientFromTap(p);return;}
 if(!allowAction()||poseLost||!H||mode!=='ready')return;
 if(repointIndex!==null){const i=repointIndex;repointIndex=null;manual=false;if(game.turn[i]){
  const d=scorePoint(transform(H,p)),before=game.turn[i],m=impactMemory[i],ex=trainingTurn[i];
  if(m)saveTipLearning(m,d,p);if(ex){const consistent=ex.calibration?.every((q,j)=>points[j]&&Math.hypot(q[0]-points[j][0],q[1]-points[j][1])<.002);trainingTurn[i]={...ex,point:consistent?p.slice():null};trainingConfirm(trainingTurn[i],d,consistent?'point corrigé':'score corrigé');}
  game.turn[i]={...d,point:p};finishEdit(false);setMessage('Score corrigé',before.label+' → '+d.label);return;
 }}
 if(game.finished||game.bust||game.turn.length>=3)return;
 if(candidate){candidate.point=p;candidate.manualPoint=p;renderCandidate();draw();return;}
 if(manual){manual=false;propose(p,null,registeredCapture());candidate.manualPoint=p;acceptCandidate();}
});
canvas.addEventListener('pointercancel',()=>{gesture=null;pointerAim=null;draw();});
$('start').onclick=startCamera;$('switchCam').onclick=()=>{facing=facing==='environment'?'user':'environment';startCamera();};$('calibrate').onclick=()=>mode==='assist-review'?beginReady():mode==='assisting'?beginAssist():calibration();$('calHelp').onclick=()=>mode==='assisting'||mode==='assist-review'?calibration():beginAssist();
$('zoom').oninput=e=>setZoom(e.target.value);$('zoomIn').onclick=()=>setZoom(zoom+.25);$('zoomOut').onclick=()=>setZoom(zoom-.25);$('zoomReset').onclick=()=>{if(game.turn.length||candidate||awaitClear||awaitEmpty)return;const assisting=mode==='assisting'||mode==='assist-review';resetZoom();if(assisting)beginAssist();else zoomState();};video.addEventListener('loadedmetadata',resize);$('stop').onclick=stopCamera;
$('manual').onclick=()=>{if(!allowAction())return;if(repointIndex!==null){repointIndex=null;manual=false;setMessage('Correction annulée','Détection automatique.');updateControls();return;}manual=true;setMessage('Pointer une fléchette','Touche sa pointe sur l’image.');};$('accept').onclick=acceptCandidate;$('flip').onclick=()=>{if(candidate?.found?.aiChoices?.length>1){const choices=candidate.found.aiChoices,i=choices.findIndex(p=>p.score.label===scorePoint(transform(H,candidate.point)).label);candidate.point=choices[(i+1)%choices.length].point;candidate.manualPoint=null;renderCandidate();draw();return;}if(!candidate?.found?.options?.length)return;const d=scorePoint(transform(H,candidate.point)),list=candidate.found.options,index=list.findIndex(v=>v.label===d.label),next=list[(index+1)%list.length],p=pointMatchingScore(candidate.found,H,next.label);if(p){candidate.point=p;candidate.manualPoint=null;renderCandidate();draw();}};$('reject').onclick=ignoreCandidate;
$('scan').onclick=()=>{if(mode!=='ready'||!allowAction()||poseLost)return;if(awaitClear||awaitEmpty){const ok=confirm('As-tu retiré toutes les fléchettes de la cible ?');if(ok){const f=registeredCapture();if(f)resumeEmpty(f);}return;}manual=false;if(dartAI.state==='error')warmAI();forceScan=true;setMessage('Analyse de l’impact…','Garde la cible visible.');};
$('miss').onclick=()=>record({label:'Miss',value:0,mult:0});$('next').onclick=()=>nextTurn(true);
$('newGame').onclick=()=>{if(window.onlineRoom&&window.onlineRoom.role!==0)return;newGame('501',game.players.map(p=>p.name),true);};
$('soloMode').onclick=()=>{if(window.onlineRoom)window.onlineRoom.close();$('onlinePanel').hidden=true;renderMode();};
$('onlineMode').onclick=()=>{$('onlinePanel').hidden=false;renderMode();};
let editIndex=0;
const possible=[{label:'Miss',value:0,mult:0},...Array.from({length:20},(_,i)=>({label:String(i+1),value:i+1,mult:1})),...Array.from({length:20},(_,i)=>({label:'D'+(i+1),value:2*(i+1),mult:2})),...Array.from({length:20},(_,i)=>({label:'T'+(i+1),value:3*(i+1),mult:3})),{label:'25',value:25,mult:1},{label:'Bull',value:50,mult:2}];
possible.forEach((d,i)=>{const opt=document.createElement('option');opt.value=String(i);opt.textContent=d.label+' · '+d.value+' pts';$('editScore').append(opt);});
function openEdit(i){if(!allowAction())return;editIndex=i;const old=game.turn[i];$('editScore').value=String(old?Math.max(0,possible.findIndex(d=>d.label===old.label)):20);$('editRemove').hidden=!old;$('editPoint').hidden=!old||mode!=='ready'||poseLost||!!candidate;$('editDialog').showModal();}
function finishEdit(refreshFrame=false){recalc();acceptedMarkers=game.turn.filter(d=>d.point).map(d=>d.point);awaitClear=!game.finished&&(game.turn.length===3||game.bust);if(mode==='ready'){if(refreshFrame){const f=registeredCapture();if(f){baseline=f;prevFrame=f;lastPresent=foregroundDiff(f,emptyFrame,mask,16,{local:Math.max(2,Math.min(4,Math.round(Math.max(f.width,f.height)/215)))}).count;}}stable=0;stableMasks=[];impactBuffer.clear();prevDiff=null;clearStable=0;}if(awaitClear)setMessage('Volée terminée','Retire tes fléchettes.');else if(!game.finished&&stream)setMessage('Prêt à lancer','');announceVisit();publishGame();draw();}
$('editForm').onsubmit=e=>{e.preventDefault();const d=possible[Number($('editScore').value)];$('editDialog').close();if(!allowAction()||!d)return;const isNew=editIndex===game.turn.length;if(isNew)record(d);else {const m=impactMemory[editIndex],p=m&&H?pointMatchingScore(m,H,d.label):null;if(m&&H&&d.label!==game.turn[editIndex].label)saveTipLearning(m,d);const ex=trainingTurn[editIndex];if(ex){trainingTurn[editIndex]={...ex,point:game.turn[editIndex].label===d.label?ex.point:null};trainingConfirm(trainingTurn[editIndex],d,trainingTurn[editIndex].point?'point corrigé':'score corrigé');}game.turn[editIndex]={...d,point:p||(d.label===game.turn[editIndex].label?game.turn[editIndex].point:null)};}finishEdit(isNew);};
$('editPoint').onclick=()=>{if(!allowAction()||!game.turn[editIndex]||mode!=='ready'||poseLost||candidate)return;$('editDialog').close();repointIndex=editIndex;manual=true;setMessage('Corriger la fléchette '+(editIndex+1),'Touche sa pointe sur la cible.');updateControls();};
$('editCancel').onclick=()=>$('editDialog').close();$('editRemove').onclick=()=>{$('editDialog').close();if(allowAction()&&game.turn[editIndex]){game.turn.splice(editIndex,1);impactMemory.splice(editIndex,1);const ex=trainingTurn[editIndex];if(ex)trainingDelete(ex.id).catch(()=>{});trainingTurn.splice(editIndex,1);finishEdit();}};
new ResizeObserver(resize).observe(viewport);window.addEventListener('pagehide',()=>{announcer.reset();wakeLock?.release().catch(()=>{});if(stream)stream.getTracks().forEach(t=>t.stop());});requestAnimationFrame(processFrame);renderGame();updateControls();draw();
