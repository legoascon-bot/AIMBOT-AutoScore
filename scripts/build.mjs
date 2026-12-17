import fs from 'node:fs';
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8'};
const assets={};for(const f of fs.readdirSync('web')) { const ext=f.slice(f.lastIndexOf('.'));assets['/'+f]={body:fs.readFileSync('web/'+f,'utf8'),type:types[ext]};}
fs.mkdirSync('dist/server',{recursive:true});fs.writeFileSync('dist/server/index.js','const ASSETS='+JSON.stringify(assets)+';\n'+fs.readFileSync('worker/handler.js','utf8'));
