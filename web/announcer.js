'use strict';
// An event is created once for a completed visit, including early cancellation,
// a successful double-out, or a visit ended manually. It travels with the score
// snapshot so both players can hear it even if the poll skips an earlier frame.
function visitVoiceEvent(state,forced=false){
 if(!state?.turn?.length||(!forced&&!state.finished&&!state.bust&&state.turn.length<3))return null;
 const n=state.players.reduce((sum,p)=>sum+(Number(p.darts)||0),0),p=state.players[state.active];
 return {id:(state.matchId||'legacy')+':'+n+':'+state.active,role:state.active,points:state.bust?0:state.turn.reduce((sum,d)=>sum+d.value,0),remaining:p.remaining,bust:!!state.bust,won:!!state.finished};
}
function voiceSignature(event){return [event.id,event.points,event.remaining,event.bust,event.won].join('|');}
function visitVoiceText(event,opponent=false,correction=false){
 if(!event)return '';
 const points=event.points+' point'+(event.points===1?'':'s');
 let text=event.bust?(opponent?'Volée adverse annulée. Zéro point.':'Volée annulée. Zéro point.'):(opponent?'Adversaire, '+points+'.':points+'.');
 if(event.won)return (correction?'Correction. ':'')+text+(opponent?' Ton adversaire gagne la partie.':' Partie gagnée !');
 if(event.remaining>0&&event.remaining<=170)text+=(opponent?' Il lui reste ':' Il te reste ')+event.remaining+' point'+(event.remaining===1?'':'s')+'.';
 return (correction?'Correction. ':'')+text;
}
class ScoreAnnouncer{
 constructor(button,{engine=typeof speechSynthesis==='undefined'?null:speechSynthesis,Utterance=typeof SpeechSynthesisUtterance==='undefined'?null:SpeechSynthesisUtterance,storage=typeof localStorage==='undefined'?null:localStorage}={}){
  this.button=button;this.engine=engine;this.Utterance=Utterance;this.storage=storage;this.available=!!engine&&!!Utterance;this.enabled=true;this.unlocked=false;this.last=null;this.lastText='';this.current=null;this.blocked=false;this.pending=null;
  try{this.enabled=storage?.getItem('aimbot-voice')!=='off';}catch{}
  this.update();
 }
 update(){
  if(!this.button)return;
  this.button.disabled=!this.available;
  this.button.textContent=!this.available?'Voix N/D':this.enabled?(this.blocked?'Activer voix':'Voix ON'):'Voix OFF';
  this.button.setAttribute('aria-pressed',String(this.available&&this.enabled));
  this.button.title=!this.available?'Synthèse vocale non disponible sur ce navigateur':this.enabled?'Désactiver les annonces de score':'Activer les annonces de score';
  if(this.blocked)this.button.title='Touche pour réactiver le son';
 }
 reset(){this.last=null;this.pending=null;this.lastText='';this.engine?.cancel();this.current=null;}
 toggle(){
  if(!this.available)return;
  if(this.enabled&&this.blocked){this.unlocked=false;this.unlock();return;}
  this.enabled=!this.enabled;try{this.storage?.setItem('aimbot-voice',this.enabled?'on':'off');}catch{}
  if(this.enabled){this.unlocked=false;this.unlock();}else {this.engine.cancel();this.current=null;this.pending=null;this.blocked=false;this.update();}
 }
 unlock(){
  if(!this.enabled||!this.available||this.unlocked)return;
  this.unlocked=true;this.blocked=false;this.update();
  // Speech starts inside a real click, important on mobile browsers that
  // restrict programmatic audio before a user gesture.
  const text=this.pending||'Annonces vocales activées.';this.pending=null;
  this.speak(text);
 }
 prime(){if(!this.unlocked&&!this.blocked)this.unlock();}
 speak(text){
  if(!this.available||!this.enabled||!text)return false;
  this.lastText=text;
  if(!this.unlocked){this.pending=text;return false;}
  try{
   this.engine.cancel();
   const utterance=new this.Utterance(text);utterance.lang='fr-FR';utterance.rate=1.02;utterance.pitch=.95;utterance.volume=1;
   const voices=this.engine.getVoices?.()||[],voice=voices.find(v=>v.lang.toLowerCase()==='fr-fr'&&v.localService)||voices.find(v=>v.lang.toLowerCase()==='fr-fr')||voices.find(v=>v.lang.toLowerCase().startsWith('fr'));
   if(voice)utterance.voice=voice;
   this.current=utterance;
   utterance.onend=()=>{if(this.current===utterance){this.current=null;this.blocked=false;this.update();}};
   utterance.onerror=e=>{if(this.current!==utterance||e.error==='canceled'||e.error==='interrupted')return;this.current=null;this.unlocked=false;this.blocked=true;this.pending=text;this.update();};
   this.engine.speak(utterance);return true;
  }catch{this.unlocked=false;this.blocked=true;this.pending=text;this.update();return false;}
 }
 observe(event,role=null,silent=false){
  if(!event||typeof event.id!=='string')return false;
  const signature=voiceSignature(event);
  if(this.last?.signature===signature)return false;
  const correction=this.last?.id===event.id;
  this.last={id:event.id,signature};
  if(silent||!this.enabled)return false;
  return this.speak(visitVoiceText(event,role!==null&&role!==event.role,correction));
 }
}
