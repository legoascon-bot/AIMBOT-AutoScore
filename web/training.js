'use strict';
// Optional, private examples. No network calls, even when playing online.
const TRAINING_KEY='aimbot-training-opt-in-v11',TRAINING_LIMIT=120;
function trainingEnabled(){try{return localStorage.getItem(TRAINING_KEY)==='yes'}catch{return false}}
function trainingOptIn(b){try{localStorage.setItem(TRAINING_KEY,b?'yes':'no');return true}catch{return false}}
function trainingDB(){return new Promise((resolve,reject)=>{
 const req=indexedDB.open('aimbot-training-v11',2);
 req.onupgradeneeded=()=>{
  const os=req.result.objectStoreNames.contains('examples')?req.transaction.objectStore('examples'):req.result.createObjectStore('examples',{keyPath:'id'});
  if(!os.indexNames.contains('retention'))os.createIndex('retention',['priority','time']);
  const c=os.openCursor();c.onsuccess=()=>{const v=c.result;if(v){const r=v.value;r.priority=r.source==='automatique non vérifié'?0:1;v.update(r);v.continue()}};
 };
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});}
async function trainingRead(){const db=await trainingDB();try{return await new Promise((resolve,reject)=>{const req=db.transaction('examples').objectStore('examples').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}finally{db.close()}}
async function trainingWrite(data){
 if(!trainingEnabled())return;
 const db=await trainingDB();try{await new Promise((resolve,reject)=>{
  const tx=db.transaction('examples','readwrite'),os=tx.objectStore('examples');os.put({...data,priority:data.source==='automatique non vérifié'?0:1});
  const n=os.count();n.onsuccess=()=>{let excess=n.result-TRAINING_LIMIT;if(excess<=0)return;const cur=os.index('retention').openKeyCursor();cur.onsuccess=()=>{const c=cur.result;if(!c||excess<=0)return;os.delete(c.primaryKey);excess--;if(excess>0)c.continue()}};

  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 })}finally{db.close()}
}
async function trainingCounts(){const db=await trainingDB();try{return await new Promise((resolve,reject)=>{const os=db.transaction('examples').objectStore('examples'),a=os.count(),b=os.index('retention').count(IDBKeyRange.bound([1,0],[1,Number.MAX_SAFE_INTEGER]));b.onsuccess=()=>resolve({total:a.result,verified:b.result});a.onerror=()=>reject(a.error);b.onerror=()=>reject(b.error)})}finally{db.close()}}
async function trainingDelete(id){if(!id)return;const db=await trainingDB();try{await new Promise((resolve,reject)=>{const tx=db.transaction('examples','readwrite');tx.objectStore('examples').delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})}finally{db.close()}}
async function trainingClear(){const db=await trainingDB();try{await new Promise((resolve,reject)=>{const tx=db.transaction('examples','readwrite');tx.objectStore('examples').clear();tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})}finally{db.close()}}
function trainingJPEG(frame){
 const src=document.createElement('canvas'),out=document.createElement('canvas');src.width=frame.width;src.height=frame.height;
 src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(frame.data),frame.width,frame.height),0,0);
 const s=Math.min(1,900/Math.max(frame.width,frame.height));out.width=Math.round(frame.width*s);out.height=Math.round(frame.height*s);out.getContext('2d').drawImage(src,0,0,out.width,out.height);
 return out.toDataURL('image/jpeg',.91);
}
function trainingExample(before,after,calibration,predicted,point,exact,found=null,suggested=null,H=null){
 if(!trainingEnabled()||!before||!after||before.width!==after.width||before.height!==after.height||!calibration)return null;
 try{return {id:crypto.randomUUID?.()||Date.now()+'-'+Math.random(),time:Date.now(),before:trainingJPEG(before),after:trainingJPEG(after),calibration:calibration.map(p=>p.slice()),predicted,point:exact&&point?point.slice():null,width:after.width,height:after.height,suggestedPoint:suggested?.slice()||null,wireWarp:H?.wireWarp||null,geometry:found?.bodyPoint?{body:found.bodyPoint,tail:found.alternate,ratio:found.tipRatio,visible:!!found.tipVisible,learned:!!found.learnedReview}:null}}catch{return null}
}
function trainingConfirm(example,d,source){
 if(example&&trainingEnabled())trainingWrite({...example,score:d.label,value:d.value,source,verified:source!=='automatique non vérifié'}).catch(()=>{});
}
