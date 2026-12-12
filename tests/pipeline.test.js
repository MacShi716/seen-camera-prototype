const P = require('../pipeline.js');
const W=64,H=48; const src={width:W,height:H,data:new Uint8ClampedArray(W*H*4)};
for(let i=0;i<src.data.length;i+=4){src.data[i]=(i/4)%256;src.data[i+1]=(i/7)%256;src.data[i+2]=(i/11)%256;src.data[i+3]=255;}
const ok=(c,m)=>{ if(!c) throw new Error('FAIL: '+m); };
const id=P.renderFrame(src,P.DEFAULT_PARAMS); let m=P.compareImages(src,id);
console.log('identity mae',m.mae); ok(m.mae===0,'identity not exact');
const p={temperature:30,tint:-10,exposure:0.5,contrast:20,saturation:15};
const a=P.renderFrame(src,p), b=P.renderFrame(src,p); m=P.compareImages(a,b);
console.log('repeat mae',m.mae,'psnr',m.psnr); ok(m.mae===0,'not deterministic');
const warm=P.renderFrame(src,{temperature:60}); const mm=P.compareImages(src,warm); console.log('warm dR',mm.dR.toFixed(2),'dB',mm.dB.toFixed(2)); ok(mm.dR>0&&mm.dB<0,'warm direction');
ok(P.compareImages(src,P.renderFrame(src,{exposure:1})).dL>0,'exposure direction');
ok(P.compareImages(src,P.renderFrame(src,{tint:50})).dG<0,'tint direction');

// 直方图
const flat=(v)=>{const o={width:10,height:10,data:new Uint8ClampedArray(400)};for(let i=0;i<400;i+=4){o.data[i]=o.data[i+1]=o.data[i+2]=v;o.data[i+3]=255;}return o;};
let h=P.histogram(flat(255)); ok(h.highlightClip===1&&h.shadowClip===0&&h.l[255]===100,'hist white');
h=P.histogram(flat(0)); ok(h.highlightClip===0&&h.shadowClip===1&&h.l[0]===100,'hist black');
h=P.histogram(flat(128)); ok(h.l[128]===100&&h.r[128]===100,'hist mid');
h=P.histogram(src); const sum=(x)=>x.reduce((s,v)=>s+v,0); ok(sum(h.r)===W*H&&sum(h.g)===W*H&&sum(h.b)===W*H&&sum(h.l)===W*H,'hist sums');
const bright=P.histogram(P.renderFrame(src,{exposure:1})), dark=P.histogram(P.renderFrame(src,{exposure:-1}));
const mean=(x)=>x.reduce((s,v,i)=>s+v*i,0)/W/H; ok(mean(bright.l)>mean(h.l)&&mean(dark.l)<mean(h.l),'hist moves with exposure');
console.log('hist OK; mean luma',mean(dark.l).toFixed(1),mean(h.l).toFixed(1),mean(bright.l).toFixed(1));

// ΔE 图、分位数
const A=flat(100), B=flat(100); m=P.compareImages(A,B,{map:true}); ok(m.p99===0&&m.dE===0&&m.deMap.every(v=>v===0),'map zero');
for(let i=0;i<400;i+=4){ if((i/4)<3){B.data[i]=130;} } // 100 像素里改 3 个
m=P.compareImages(A,B,{map:true}); ok(m.diffPixels===3&&m.deMap.filter(v=>v>0).length===3,'map count');
ok(m.p99>0&&m.p99<=m.maxDE,'p99 range '+m.p99+' '+m.maxDE);
const hm=P.heatImage(m.deMap,10,10,900); ok(hm.pool===1&&hm.image.data[0]>8,'heat hot pixel');
const c0=[8,8,28]; const z=P.heatImage(new Float32Array(100),10,10,900); ok(z.image.data[0]===8&&z.image.data[1]===8&&z.image.data[2]===28,'heat zero color');
const pooled=P.heatImage(m.deMap,10,10,5); ok(pooled.pool===2&&pooled.image.width===5,'heat pool');
const am=P.ampImage(A,B,10,900); ok(am.nonZeroCells===3&&am.maxChannelDiff===30&&am.image.data[0]===255,'amp '+am.maxChannelDiff);
const az=P.ampImage(A,A,10,900); ok(az.nonZeroCells===0&&az.image.data[0]===0,'amp zero');
const col=[]; P.heatColor(15,col,0); ok(col[0]===230&&col[1]===20,'heat 15+ red');
console.log('ALL PIPELINE TESTS OK');
