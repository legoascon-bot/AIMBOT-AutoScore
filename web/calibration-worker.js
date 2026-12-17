'use strict';
importScripts('geometry.js','palette.js','bull.js','orientation.js','wires.js','calibration.js');
self.onmessage=({data:{id,frame,seed}})=>{
 try{
  // First try the inexpensive known palette, then adapt it to this camera.
  const fit=autoCalibrate(frame,{seed})||autoCalibrate(frame,{adaptive:true,seed});
  self.postMessage({id,fit});
 }catch(e){self.postMessage({id,fit:null,error:String(e)});}
};
