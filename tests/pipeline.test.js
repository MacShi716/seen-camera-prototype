const P = require('../pipeline.js');
const W=64,H=48; const src={width:W,height:H,data:new Uint8ClampedArray(W*H*4)};
for(let i=0;i<src.data.length;i+=4){src.data[i]=(i/4)%256;src.data[i+1]=(i/7)%256;src.data[i+2]=(i/11)%256;src.data[i+3]=255;}
const id=P.renderFrame(src,P.DEFAULT_PARAMS); let m=P.compareImages(src,id);
console.log('identity mae',m.mae); if(m.mae!==0) throw new Error('identity not exact');
const p={temperature:30,tint:-10,exposure:0.5,contrast:20,saturation:15};
const a=P.renderFrame(src,p), b=P.renderFrame(src,p); m=P.compareImages(a,b);
console.log('repeat mae',m.mae,'psnr',m.psnr); if(m.mae!==0) throw new Error('not deterministic');
const warm=P.renderFrame(src,{temperature:60}); const mm=P.compareImages(src,warm); console.log('warm dR',mm.dR.toFixed(2),'dB',mm.dB.toFixed(2)); if(!(mm.dR>0&&mm.dB<0)) throw new Error('warm direction wrong');
const br=P.compareImages(src,P.renderFrame(src,{exposure:1})); if(!(br.dL>0)) throw new Error('exposure direction'); 
const mg=P.compareImages(src,P.renderFrame(src,{tint:50})); if(!(mg.dG<0)) throw new Error('tint direction');
console.log('ALL PIPELINE TESTS OK');
