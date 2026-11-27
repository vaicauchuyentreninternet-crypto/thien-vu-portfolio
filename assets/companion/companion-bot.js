/* TV Companion V3 — a single persistent WebGL2 renderer for the provided GLB mesh.
   No CDN, no external scripts. Head motion is a neck-region vertex deformation, not a skeletal rig. */
(() => {
  'use strict';
  const dock=document.getElementById('tv-companion');
  if(!dock)return;
  const canvas=dock.querySelector('canvas'), fallback=dock.querySelector('.tv-companion-fallback');
  const button=dock.querySelector('.tv-companion-toggle'), interaction=dock.querySelector('.tv-companion-hit');
  const bubble=dock.querySelector('.tv-companion-bubble'), nextLink=bubble.querySelector('a');
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const mobile=matchMedia('(max-width:720px)');
  const route={home:['systems','#automation-lab','Systems'],systems:['work','#work','Case Studies'],work:['experience','#experience','Experience'],experience:['direction','#vision','Direction'],direction:['contact','#contact','Contact'],contact:['home','#top','Overview']};
  const state={x:innerWidth*.76,y:innerHeight*.45,seen:false,yaw:0,pitch:0,headYaw:0,headPitch:0,bodyYaw:0,bodyPitch:0,roll:0,ready:false,collapsed:false,frameCount:0,triangleCount:0,status:'loading'};
  let gl,program,vao,uniforms,raf=0,last=0,lastDraw=0,prevTime=0,indexCount=0,modelData=null,disposed=false,loadSerial=0;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const base=new URL('guide-bot-web.glb',document.currentScript.src).href;
  const VERT=`#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPosition;
  layout(location=1) in vec3 aNormal;
  layout(location=2) in vec2 aUV;
  uniform vec4 uAngles; // head yaw, head pitch, body yaw, body pitch
  uniform vec4 uView; // horizontal scale, vertical scale, bob, roll
  out vec3 vPosition;out vec3 vNormal;out vec2 vUV;
  vec3 yaw(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(c*p.x+s*p.z,p.y,-s*p.x+c*p.z);}
  vec3 pitch(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(p.x,c*p.y-s*p.z,s*p.y+c*p.z);}
  vec3 roll(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(c*p.x-s*p.y,s*p.x+c*p.y,p.z);}
  void main(){
    vec3 p=aPosition,n=aNormal;
    // The helmet is above the neck; taper the deformation through the narrow collar.
    // Keep the lateral scarf tails attached to the torso. Positive X rotation looks down.
    float w=smoothstep(.535,.605,p.y)*(1.-(1.-smoothstep(.59,.63,p.y))*smoothstep(.25,.34,abs(p.x)))*(1.-smoothstep(.205,.235,-p.z));
    vec3 neck=vec3(0.,.555,-.027);
    vec3 h=yaw(pitch(p-neck,uAngles.y),uAngles.x)+neck;
    vec3 hn=yaw(pitch(n,uAngles.y),uAngles.x);
    p=mix(p,h,w);n=normalize(mix(n,hn,w));
    p-=vec3(0.,.478,-.035);
    p=roll(yaw(pitch(p,uAngles.w),uAngles.z),uView.w);n=normalize(roll(yaw(pitch(n,uAngles.w),uAngles.z),uView.w));
    p.y+=uView.z;vPosition=p;vNormal=n;vUV=aUV;
    gl_Position=vec4(p.x*uView.x,p.y*uView.y,-p.z*.95,1.);
  }`;
  const FRAG=`#version 300 es
  precision highp float;
  in vec3 vPosition;in vec3 vNormal;in vec2 vUV;
  uniform sampler2D uBase;uniform sampler2D uMR;uniform sampler2D uNormal;
  out vec4 color;
  vec3 toLinear(vec3 x){return pow(max(x,vec3(0.)),vec3(2.2));}
  vec3 toSRGB(vec3 x){return pow(max(x,vec3(0.)),vec3(1./2.2));}
  void main(){
    vec3 base=toLinear(texture(uBase,vUV).rgb);vec2 mr=texture(uMR,vUV).gb;float rough=clamp(mr.x,.18,.95),metal=clamp(mr.y,0.,1.);
    vec3 N=normalize(vNormal);vec3 dp1=dFdx(vPosition),dp2=dFdy(vPosition);vec2 duv1=dFdx(vUV),duv2=dFdy(vUV);
    vec3 T=dp1*duv2.y-dp2*duv1.y;vec3 B=dp2*duv1.x-dp1*duv2.x;float det=duv1.x*duv2.y-duv1.y*duv2.x;
    if(abs(det)>1e-9&&dot(T,T)>1e-11&&dot(B,B)>1e-11){T=normalize(T*sign(det));B=normalize(B*sign(det));vec3 map=texture(uNormal,vUV).xyz*2.-1.;map.xy*=.48;N=normalize(mat3(T,B,N)*normalize(map));}
    vec3 V=vec3(0.,0.,1.);vec3 L=normalize(vec3(-.6,.9,1.35)),F=normalize(vec3(.8,.3,.7)),R=normalize(vec3(.1,.8,-.5));
    float diffuse=max(dot(N,L),0.);float fill=max(dot(N,F),0.);float rim=max(dot(N,R),0.);
    float spec=pow(max(dot(N,normalize(L+V)),0.),mix(120.,10.,rough));float spec2=pow(max(dot(N,normalize(F+V)),0.),mix(60.,8.,rough));
    vec3 f0=mix(vec3(.035),base,metal);
    vec3 lit=base*(.65+.46*diffuse+.22*fill+.13*rim)+f0*(spec*.52+spec2*.19);
    color=vec4(toSRGB(lit),1.);
  }`;
  function compile(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
  function buildProgram(){const p=gl.createProgram();const vs=compile(gl.VERTEX_SHADER,VERT),fs=compile(gl.FRAGMENT_SHADER,FRAG);gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);gl.deleteShader(vs);gl.deleteShader(fs);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;}
  function loadGLB(buffer){
    const dv=new DataView(buffer);if(dv.getUint32(0,true)!==0x46546c67||dv.getUint32(4,true)!==2)throw Error('Expected GLB 2.0');
    let offset=12,j=null,bin=null;while(offset+8<=buffer.byteLength){const size=dv.getUint32(offset,true),type=dv.getUint32(offset+4,true);offset+=8;if(offset+size>buffer.byteLength)throw Error('Invalid GLB chunk');if(type===0x4e4f534a)j=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,offset,size)));if(type===0x004e4942)bin=offset;offset+=size;}
    if(!j||bin===null)throw Error('Missing mesh chunks');
    const prim=j.meshes[0].primitives[0],types={5126:Float32Array,5125:Uint32Array,5123:Uint16Array,5121:Uint8Array},n={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
    const access=i=>{const a=j.accessors[i],v=j.bufferViews[a.bufferView];return new types[a.componentType](buffer,bin+(v.byteOffset||0)+(a.byteOffset||0),a.count*n[a.type]);};
    const img=i=>{const d=j.images[j.textures[i].source],v=j.bufferViews[d.bufferView];return new Blob([new Uint8Array(buffer,bin+(v.byteOffset||0),v.byteLength)],{type:d.mimeType});};
    const mat=j.materials[prim.material],pbr=mat.pbrMetallicRoughness;
    return {pos:access(prim.attributes.POSITION),norm:access(prim.attributes.NORMAL),uv:access(prim.attributes.TEXCOORD_0),indices:access(prim.indices),images:[img(pbr.baseColorTexture.index),img(pbr.metallicRoughnessTexture.index),img(mat.normalTexture.index)]};
  }
  async function texture(blob,slot){
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'});
    const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,t);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,bitmap);bitmap.close();
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.generateMipmap(gl.TEXTURE_2D);return t;
  }
  async function initialize(){
    const serial=++loadSerial;
    try{
      gl=canvas.getContext('webgl2',{alpha:true,antialias:true,depth:true,premultipliedAlpha:false,powerPreference:'low-power'});if(!gl)throw Error('WebGL2 unavailable');
      if(!modelData){const response=await fetch(base);if(!response.ok)throw Error('GLB HTTP '+response.status);modelData=loadGLB(await response.arrayBuffer());}
      if(serial!==loadSerial||gl.isContextLost())return;
      program=buildProgram();gl.useProgram(program);vao=gl.createVertexArray();gl.bindVertexArray(vao);
      const attrs=[modelData.pos,modelData.norm,modelData.uv];attrs.forEach((data,i)=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,i===2?2:3,gl.FLOAT,false,0,0);});
      const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,modelData.indices,gl.STATIC_DRAW);indexCount=modelData.indices.length;state.triangleCount=indexCount/3;
      // Sequential uploads avoid texture-unit races during asynchronous decoding.
      for(let i=0;i<3;i++){await texture(modelData.images[i],i);if(serial!==loadSerial||gl.isContextLost())return;}
      uniforms={angles:gl.getUniformLocation(program,'uAngles'),view:gl.getUniformLocation(program,'uView')};['uBase','uMR','uNormal'].forEach((n,i)=>gl.uniform1i(gl.getUniformLocation(program,n),i));
      gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.clearColor(0,0,0,0);gl.disable(gl.CULL_FACE);
      state.ready=true;state.status='ready';dock.dataset.model='glb';resize();draw(performance.now());dock.classList.add('is-3d-ready');wake();
    }catch(error){state.ready=false;state.status='fallback';dock.dataset.model='fallback';dock.classList.remove('is-3d-ready');console.warn('[TV Companion] GLB renderer fallback:',error.message);}
  }
  function resize(){const r=canvas.getBoundingClientRect();const dpr=Math.min(devicePixelRatio||1,mobile.matches?1.4:1.8);const w=Math.max(1,Math.round(r.width*dpr)),h=Math.max(1,Math.round(r.height*dpr));if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}if(state.ready&&gl)gl.viewport(0,0,w,h);if(reduce.matches&&state.ready)draw(performance.now());}
  function calculateTarget(){
    if(!state.seen||reduce.matches)return [0,0];
    const r=canvas.getBoundingClientRect();const x0=r.left+r.width*.5,y0=r.top+r.height*.31;
    const dx=state.x-x0,dy=state.y-y0;
    // Normalize against each edge of the viewport, not the tiny robot bounding box.
    // This gives the bottom edge a complete downward range, even for a right-side dock.
    const nx=clamp(dx/Math.max(24,dx>=0?innerWidth-x0:x0),-1,1);
    const ny=clamp(dy/Math.max(24,dy>=0?innerHeight-y0:y0),-1,1);
    return [nx,ny];
  }
  function draw(t){
    if(!state.ready||state.collapsed||!gl||gl.isContextLost())return;
    const dt=prevTime?Math.min(.075,(t-prevTime)/1000):.033;prevTime=t;
    const [nx,ny]=calculateTarget();const ease=1-Math.exp(-dt*9);
    state.yaw+=(nx*.66-state.yaw)*ease;
    state.pitch+=((ny>=0?ny*.59:ny*.44)-state.pitch)*ease;
    state.bodyYaw+=(nx*.21-state.bodyYaw)*ease;state.bodyPitch+=(ny*.10-state.bodyPitch)*ease;
    state.headYaw=state.yaw;state.headPitch=state.pitch;
    state.roll+=(-nx*.055-state.roll)*ease;
    const ratio=canvas.width/Math.max(1,canvas.height),half=Math.max(.61,.61/ratio),sx=1/(half*ratio),sy=1/half;
    const bob=reduce.matches?0:Math.sin(t*.0021)*.015;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(program);gl.bindVertexArray(vao);
    gl.uniform4f(uniforms.angles,state.headYaw,state.headPitch,state.bodyYaw,state.bodyPitch);gl.uniform4f(uniforms.view,sx,sy,bob,state.roll);
    gl.drawElements(gl.TRIANGLES,indexCount,modelData.indices instanceof Uint32Array?gl.UNSIGNED_INT:modelData.indices instanceof Uint16Array?gl.UNSIGNED_SHORT:gl.UNSIGNED_BYTE,0);
    state.frameCount++;
  }
  function loop(t){raf=0;if(disposed||!state.ready||state.collapsed||document.hidden||reduce.matches)return;const interval=mobile.matches?40:32;if(t-lastDraw>=interval-2){draw(t);lastDraw=t;}raf=requestAnimationFrame(loop);}
  function wake(){if(state.ready&&!state.collapsed&&!document.hidden&&!disposed){if(reduce.matches){draw(performance.now());return;}if(!raf){prevTime=0;raf=requestAnimationFrame(loop);}}}
  function stop(){cancelAnimationFrame(raf);raf=0;}
  function point(e){if(e.pointerType==='touch'&&e.type==='pointermove'&&!e.isPrimary)return;state.x=e.clientX;state.y=e.clientY;state.seen=true;if(!state.ready&&!reduce.matches){const [nx,ny]=calculateTarget();fallback.style.transform=`perspective(500px) rotateY(${nx*10}deg) rotateX(${-ny*8}deg)`;}wake();}
  // Capture phase: tracking continues above every section, even interactive demos that stop propagation.
  window.addEventListener('pointermove',point,{capture:true,passive:true});window.addEventListener('pointerdown',point,{capture:true,passive:true});
  window.addEventListener('blur',()=>{state.seen=false;fallback.style.transform='';});
  function updateRoute(id){const [page,hash,title]=route[id]||route.home;nextLink.dataset.page=page;nextLink.href=hash;nextLink.textContent='Explore '+title+' ↗';bubble.hidden=true;interaction.setAttribute('aria-expanded','false');}
  function setCollapsed(on){state.collapsed=on;dock.classList.toggle('is-collapsed',on);button.setAttribute('aria-expanded',String(!on));button.textContent=on?'Show guide':'−';button.title=on?'Show companion':'Hide companion';button.setAttribute('aria-label',button.title);bubble.hidden=true;interaction.setAttribute('aria-expanded','false');if(on)stop();else{resize();wake();}}
  button.addEventListener('click',()=>setCollapsed(!state.collapsed));interaction.addEventListener('click',()=>{bubble.hidden=!bubble.hidden;interaction.setAttribute('aria-expanded',String(!bubble.hidden));});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){bubble.hidden=true;interaction.setAttribute('aria-expanded','false');}});
  window.addEventListener('tv:pagechange',e=>updateRoute(e.detail?.id));updateRoute(document.body.dataset.activePage||'home');
  new ResizeObserver(resize).observe(canvas);window.addEventListener('resize',resize,{passive:true});
  document.addEventListener('visibilitychange',()=>document.hidden?stop():wake());
  reduce.addEventListener?.('change',()=>{stop();state.yaw=state.pitch=state.headYaw=state.headPitch=state.bodyYaw=state.bodyPitch=state.roll=0;fallback.style.transform='';wake();});
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();++loadSerial;state.ready=false;state.status='context-lost';dock.classList.remove('is-3d-ready');dock.dataset.model='fallback';stop();});
  canvas.addEventListener('webglcontextrestored',initialize);
  window.TVCompanion={version:'glb-global-v3',canvas,state,get webglReady(){return state.ready;},setCollapsed,calculateTarget};
  initialize();
})();
