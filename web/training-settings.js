'use strict';
const collect=document.getElementById('collect'),count=document.getElementById('count'),exportButton=document.getElementById('export'),clearButton=document.getElementById('clear');
collect.checked=trainingEnabled();
async function refresh(){try{const {total,verified}=await trainingCounts();count.textContent=total+' / '+TRAINING_LIMIT+' exemples · '+verified+' confirmés ou corrigés';exportButton.disabled=clearButton.disabled=!total}catch{count.textContent='Stockage local indisponible.';exportButton.disabled=clearButton.disabled=true}}
collect.onchange=()=>{if(!trainingOptIn(collect.checked)){collect.checked=false;count.textContent='Stockage local indisponible.'}};
exportButton.onclick=async()=>{try{const rows=await trainingRead();const blob=new Blob([JSON.stringify({format:'aimbot-training-v12',examples:rows})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='aimbot-exemples-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}catch{count.textContent='Export impossible.'}};
clearButton.onclick=async()=>{if(confirm('Effacer tous les exemples locaux ?')){try{await trainingClear();await refresh()}catch{count.textContent='Suppression impossible.'}}};
window.addEventListener('focus',refresh);refresh();
