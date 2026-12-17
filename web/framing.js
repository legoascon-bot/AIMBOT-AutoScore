'use strict';
// Zoom removes excess along the long axis first so a portrait phone can
// enlarge a circular target without immediately cutting off its sides.
// All measurements and overlay points are relative to the selected crop.
function cropRect(width,height,zoom=1,cx=.5,cy=.5){
 const z=Math.max(1,Math.min(4,Number(zoom)||1));
 let w,h;
 if(width>=height){w=width/z;h=Math.min(height,w);}else{h=height/z;w=Math.min(width,h);}
 w=Math.max(1,Math.min(width,w));h=Math.max(1,Math.min(height,h));
 const x=Math.max(0,Math.min(width-w,cx*width-w/2)),y=Math.max(0,Math.min(height-h,cy*height-h/2));
 return {x,y,w,h};
}
const WIRE_POINTS=[0,1,2,3].map(i=>{const a=Math.PI/20+i*Math.PI/2;return [Math.sin(a),-Math.cos(a)];});
const WIRE_LABELS=['20 / 1','6 / 10','3 / 19','11 / 14'];
function wireCalibration(taps){
 if(!validCalibration(taps))return null;
 const inv=homography(WIRE_POINTS,taps);
 if(!inv)return null;
 const card=CARDINALS.map(p=>transform(inv,p));
 return validCalibration(card)?card:null;
}
