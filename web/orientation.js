'use strict';
// The alternating ring colors have ten possible rotations. Resolve them by
// reading visible white number labels in a rectified image of the board.
const MINI_DIGITS=[
 ['01110','10001','10001','10001','10001','10001','01110'],
 ['00100','01100','00100','00100','00100','00100','01110'],
 ['01110','10001','00001','00010','00100','01000','11111'],
 ['11110','00001','00001','01110','00001','00001','11110'],
 ['00010','00110','01010','10010','11111','00010','00010'],
 ['11111','10000','10000','11110','00001','00001','11110'],
 ['01110','10000','10000','11110','10001','10001','01110'],
 ['11111','00001','00010','00100','01000','01000','01000'],
 ['01110','10001','10001','01110','10001','10001','01110'],
 ['01110','10001','10001','01111','00001','00001','01110']
];
let labelTemplates=null;
function normalizeGlyph(bits,w,h){
 let x1=w,y1=h,x2=-1,y2=-1,count=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(bits[y*w+x]){x1=Math.min(x1,x);x2=Math.max(x2,x);y1=Math.min(y1,y);y2=Math.max(y2,y);count++;}
 if(x2<x1||y2<y1||count<5)return null;
 const bw=x2-x1+1,bh=y2-y1+1;
 if(bw<2||bh<3||count/(bw*bh)<.075||count/(bw*bh)>.88)return null;
 const N=20,out=new Uint8Array(N*N);
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){const xx=Math.min(x2,x1+Math.floor(x*bw/N)),yy=Math.min(y2,y1+Math.floor(y*bh/N));out[y*N+x]=bits[yy*w+xx];}
 const dilated=new Uint8Array(N*N);let total=0;for(let i=0;i<out.length;i++)if(out[i]){total++;const x=i%N,y=(i/N)|0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(x+dx>=0&&x+dx<N&&y+dy>=0&&y+dy<N)dilated[(y+dy)*N+x+dx]=1;}
 return {out,dilated,total,ratio:bw/bh};
}
function numberTemplates(){
 if(labelTemplates)return labelTemplates;labelTemplates=Array.from({length:21},()=>[]);
 for(let n=1;n<=20;n++){
  const chars=String(n).split('').map(v=>MINI_DIGITS[Number(v)]),w=chars.length*6-1,h=7,bits=new Uint8Array(w*h);
  for(let i=0;i<chars.length;i++)for(let y=0;y<7;y++)for(let x=0;x<5;x++)bits[y*w+i*6+x]=Number(chars[i][y][x]);
  const g=normalizeGlyph(bits,w,h);if(g)labelTemplates[n].push(g);
 }
 if(typeof document!=='undefined'||typeof OffscreenCanvas!=='undefined'){
  const canvas=typeof document!=='undefined'?document.createElement('canvas'):new OffscreenCanvas(96,64);canvas.width=96;canvas.height=64;const ctx=canvas.getContext('2d',{willReadFrequently:true});
  for(let n=1;n<=20;n++)for(const font of ['400 43px Arial','700 43px Arial','400 43px sans-serif','700 43px sans-serif','400 43px monospace']){
   ctx.fillStyle='#000';ctx.fillRect(0,0,96,64);ctx.fillStyle='#fff';ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(n),48,32);
   const img=ctx.getImageData(0,0,96,64),bits=new Uint8Array(96*64);for(let i=0;i<bits.length;i++)bits[i]=img.data[i*4]>112?1:0;const g=normalizeGlyph(bits,96,64);if(g)labelTemplates[n].push(g);
  }
 }
 return labelTemplates;
}
function glyphSimilarity(a,b){
 let am=0,bm=0;for(let i=0;i<a.out.length;i++){if(a.out[i]&&b.dilated[i])am++;if(b.out[i]&&a.dilated[i])bm++;}
 const shape=(am/Math.max(1,a.total)+bm/Math.max(1,b.total))/2;
 const ratio=Math.exp(-Math.abs(Math.log(a.ratio/b.ratio))*.45);return shape*.87+ratio*.13;
}
function rotatePose(p,t){
 const [cx,cy,a,b,c,d,px,py]=p,cs=Math.cos(t),sn=Math.sin(t);
 return [cx,cy,a*cs+b*sn,-a*sn+b*cs,c*cs+d*sn,-c*sn+d*cs,px*cs+py*sn,-px*sn+py*cs];
}
function orientBoard(frame,p){
 const {width:w,height:h,data}=frame;
 const project=(pose,x,y)=>{const [cx,cy,a,b,c,d,px,py]=pose,z=1+px*x+py*y;return [cx+(a*x+b*y)/z,cy+(c*x+d*y)/z];};
 const choices=Array.from({length:10},(_,i)=>rotatePose(p,i*Math.PI/5));
 // Upright fallback chooses the orientation whose 20 direction best agrees
 // with image-up, not the topmost point of the projected ellipse.
 let fallback=0,bestUp=-Infinity;
 for(let i=0;i<choices.length;i++){const q=choices[i];const [x,y]=project(q,0,-1),dx=x-q[0],dy=y-q[1],up=-dy/Math.hypot(dx,dy);if(up>bestUp){bestUp=up;fallback=i;}}
 const templates=numberTemplates(),N=28,ratings=[];
 function extract(pose,angle,r,rot){
  const u=r*Math.sin(angle),v=-r*Math.cos(angle),cs=Math.cos(rot),sn=Math.sin(rot),vals=new Uint8Array(N*N);let valid=0;
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
   const dx=(x/(N-1)-.5)*.24,dy=(y/(N-1)-.5)*.19,[ix,iy]=project(pose,u+dx*cs-dy*sn,v+dx*sn+dy*cs);let xi=Math.round(ix),yi=Math.round(iy);
   if(xi<0||yi<0||xi>=w||yi>=h)continue;const k=(yi*w+xi)*4,rr=data[k],gg=data[k+1],bb=data[k+2];const white=Math.min(rr,gg,bb)-.22*(Math.max(rr,gg,bb)-Math.min(rr,gg,bb));
   vals[y*N+x]=Math.max(0,Math.round(white));valid++;
  }
  if(valid<N*N*.96)return null;
  const sorted=Array.from(vals).sort((a,b)=>a-b),mid=sorted[(sorted.length*.5)|0],peak=sorted[(sorted.length*.94)|0];
  if(peak-mid<26||peak<75)return null;
  const level=Math.max(68,mid+(peak-mid)*.48),raw=new Uint8Array(N*N),bits=new Uint8Array(N*N),seen=new Uint8Array(N*N);
  for(let i=0;i<raw.length;i++)raw[i]=vals[i]>level?1:0;
  // Cut away illuminated wood/wall and silver wire touching the patch
  // boundary. Keep central bright glyph components, including both digits.
  const comps=[];
  for(let i=0;i<raw.length;i++)if(raw[i]&&!seen[i]){
   const ids=[i];seen[i]=1;let x0=N,y0=N,x1=0,y1=0,mx=0,my=0;
   for(let j=0;j<ids.length;j++){const k=ids[j],x=k%N,y=(k/N)|0;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);mx+=x;my+=y;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx<0||xx>=N||yy<0||yy>=N)continue;const q=yy*N+xx;if(raw[q]&&!seen[q]){seen[q]=1;ids.push(q);}}
   }
   mx/=ids.length;my/=ids.length;
   if(ids.length>=3&&ids.length<N*N*.28&&x0>0&&y0>0&&x1<N-1&&y1<N-1&&Math.abs(mx-(N-1)/2)<N*.36&&Math.abs(my-(N-1)/2)<N*.32&&y1-y0>=2)comps.push({ids,mx,my,x0,y0,x1,y1});
  }
  if(!comps.length)return null;
  comps.sort((a,b)=>(b.ids.length/(1+Math.hypot(b.mx-N/2,b.my-N/2)*.12))-(a.ids.length/(1+Math.hypot(a.mx-N/2,a.my-N/2)*.12)));
  const main=comps[0];let n=0;
  for(const comp of comps)if(Math.abs(comp.my-main.my)<N*.22&&Math.abs(comp.mx-main.mx)<N*.40){for(const i of comp.ids){bits[i]=1;n++;}}
  if(n<7||n>N*N*.38)return null;
  return normalizeGlyph(bits,N,N);
 }
 // Several common number ring radii. Read a subset first for speed.
 for(let k=0;k<choices.length;k++){
  const pose=choices[k];let score=0,good=0,usable=0;
  for(const j of [0,2,4,6,8,10,12,14,16,18,1,5,9,13,17]){
   const angle=j*Math.PI/10,num=SEGMENTS[j];let max=0,alternative=0;
   for(const r of [1.115,1.16,1.205,1.25,1.29,1.33])for(const rot of [0,angle]){
    const glyph=extract(pose,angle,r,rot);if(!glyph)continue;
    let target=0,other=0;for(let n=1;n<=20;n++){let quality=0;for(const t of templates[n])quality=Math.max(quality,glyphSimilarity(glyph,t));if(n===num)target=quality;else other=Math.max(other,quality);}
    if(target>max){max=target;alternative=other;}
   }
   if(max>0){usable++;score+=max-alternative; if(max>.76&&max-alternative>.012)good++;}
  }
  ratings.push({k,score,good,usable});
 }
 ratings.sort((a,b)=>(b.good*.25+b.score)-(a.good*.25+a.score));
 const best=ratings[0],second=ratings[1];
 // A few accidental matches are not sufficient to change orientation.
 const margin=(best.good*.25+best.score)-(second.good*.25+second.score);
 const verified=(best.good>=5&&best.usable>=7&&margin>.35)||(best.good>=4&&best.usable>=9&&best.score>-.4&&margin>.8);
 return {pose:choices[verified?best.k:fallback],verified,good:best.good,ratings:ratings.slice(0,3)};
}
