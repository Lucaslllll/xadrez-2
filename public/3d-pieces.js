import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';

(function () {
  const board = document.getElementById('board');
  if (!board) return;
  const wrap = board.closest('.board-wrap') || board.parentElement;
  const canvas = document.createElement('canvas');
  canvas.className = 'piece-renderer-3d'; canvas.setAttribute('aria-hidden', 'true'); canvas.style.display='none';
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); }
  catch (_) { canvas.remove(); return; }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4.8,4.8,4.8,-4.8,.1,100);
  camera.up.set(0,0,-1);
  camera.position.set(0, 24, .01); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0,1,0),0);
  let cameraView = '';
  scene.add(new THREE.HemisphereLight(0xfff3df, 0x17101d, 1.35));
  const key = new THREE.DirectionalLight(0xffe4b5, 3.1); key.position.set(-5, 12, 7); scene.add(key);
  const rim = new THREE.DirectionalLight(0x8e57ff, 2.2); rim.position.set(7, 7, -8); scene.add(rim);
  const fill = new THREE.DirectionalLight(0x83cfff, 1.1); fill.position.set(3, 6, 8); scene.add(fill);
  if (wrap && wrap !== board) wrap.appendChild(canvas);
  let renderMargin = 0, renderWidth = 0, renderHeight = 0;
  const groups = new Map();
  const modelCache = Object.create(null), loader = new GLTFLoader();
  const mat = (color, metalness, roughness) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
  const baseTop = mat(0xf3d996, .72, .22), ivory = mat(0xfff0ce, .42, .25), dark = mat(0x282735, .78, .2), darkHi = mat(0x62566f, .62, .24), gold = mat(0xffca58, .8, .18);
  function makeFinishTextures() {
    const size = 256, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ebe7dc'; ctx.fillRect(0,0,size,size);
    let seed = 72631;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i=0;i<2600;i++) {
      const x=rand()*size,y=rand()*size,a=.035+rand()*.12;
      ctx.fillStyle=rand()>.5?`rgba(255,255,255,${a})`:`rgba(52,38,22,${a})`;
      ctx.fillRect(x,y,.7+rand()*2,1+rand()*5);
    }
    ctx.lineWidth=1;
    for(let i=0;i<24;i++){
      const x=rand()*size;ctx.strokeStyle=`rgba(110,82,48,${.05+rand()*.065})`;
      ctx.beginPath();ctx.moveTo(x,0);ctx.bezierCurveTo(x+rand()*16,80,x-rand()*16,170,x+rand()*12,size);ctx.stroke();
    }
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    return texture;
  }
  const finishTexture=makeFinishTextures();
  const modelMaterials = {
    white: new THREE.MeshPhysicalMaterial({ color:0xffffff,vertexColors:true,map:finishTexture,roughness:.4,metalness:.04,clearcoat:.24,clearcoatRoughness:.32,bumpMap:finishTexture,bumpScale:.014 }),
    black: new THREE.MeshPhysicalMaterial({ color:0xffffff,vertexColors:true,map:finishTexture,roughness:.38,metalness:.08,clearcoat:.3,clearcoatRoughness:.28,bumpMap:finishTexture,bumpScale:.014 })
  };
  const trimMaterials = { white:mat(0xa77b35,.5,.34), black:mat(0x777987,.42,.38) };
  const shadowGeometry = new THREE.CircleGeometry(.019,32);
  const shadowMaterial = new THREE.MeshBasicMaterial({color:0x080911,transparent:true,opacity:.24,depthWrite:false});
  const trimGeometries = [new THREE.TorusGeometry(.0187,.00075,8,40),new THREE.TorusGeometry(.0165,.00042,8,40)];
  const fallbackCache = Object.create(null);
  const vertexColor = new THREE.Color();
  function remapVertexColors(root, white) {
    root.traverse(o => {
      if (!o.isMesh) return;
      const geometry=o.geometry, positions=geometry.attributes.position;
      if(!geometry.attributes.uv&&positions){
        geometry.computeBoundingBox();const box=geometry.boundingBox,size=box.getSize(new THREE.Vector3()),uv=[];
        for(let i=0;i<positions.count;i++){
          const x=positions.getX(i),y=positions.getY(i),z=positions.getZ(i);
          uv.push(Math.atan2(z,x)/(Math.PI*2)+.5,(y-box.min.y)/Math.max(.0001,size.y));
        }
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      }
      if(!geometry.attributes.color)return;
      const attr=geometry.attributes.color, lumas=[];
      for(let i=0;i<attr.count;i++){
        const l=.2126*attr.getX(i)+.7152*attr.getY(i)+.0722*attr.getZ(i);lumas.push(l);
      }
      const lo=Math.min(...lumas),hi=Math.max(...lumas),range=Math.max(.0001,hi-lo);
      for(let i=0;i<attr.count;i++){
        const t=(lumas[i]-lo)/range;
        if(white) vertexColor.setRGB(.78+t*.18,.72+t*.2,.58+t*.22);
        else vertexColor.setRGB(.025+t*.075,.028+t*.08,.04+t*.095);
        attr.setXYZ(i,vertexColor.r,vertexColor.g,vertexColor.b);
      }
      attr.needsUpdate=true;
    });
  }
  function addModelDetails(group, white) {
    const trim=trimMaterials[white?'white':'black'];
    const shadow=new THREE.Mesh(shadowGeometry,shadowMaterial);
    shadow.rotation.x=-Math.PI/2;shadow.position.y=.0004;group.add(shadow);
    trimGeometries.forEach((geometry,i)=>{
      const ring=new THREE.Mesh(geometry,trim);
      ring.rotation.x=Math.PI/2;ring.position.y=.0025+i*.003;ring.castShadow=true;group.add(ring);
    });
  }
  function lathe(profile, material, seg=32) { const m = new THREE.Mesh(new THREE.LatheGeometry(profile.map(p=>new THREE.Vector2(p[0],p[1])),seg),material); m.castShadow=true; m.receiveShadow=true; return m; }
  function orb(rad,y,material){const o=new THREE.Mesh(new THREE.SphereGeometry(rad,20,14),material);o.position.y=y;o.castShadow=true;return o;}
  function make(code) {
    const suffix=code[0]==='w'?'orange':'blue', model=modelCache[code[1]+'-'+suffix];
    if(model){const clone=model.clone(true),white=code[0]==='w';clone.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;o.material=modelMaterials[white?'white':'black'];}});addModelDetails(clone,white);return clone;}
    if(fallbackCache[code]) return fallbackCache[code].clone(true);
    const white=code[0]==='w', type=code[1], main=white?ivory:dark, accent=white?baseTop:darkHi;
    const g=new THREE.Group();
    g.add(lathe([[.25,0],[.31,.035],[.32,.09],[.26,.14],[.2,.18],[.18,.24],[.23,.29],[.23,.34],[.15,.4],[.13,.48],[.22,.56],[.24,.62],[.15,.68],[.11,.75]],main));
    g.add(lathe([[.26,.13],[.3,.15],[.29,.18],[.2,.2]],accent));
    const collar=lathe([[.13,.46],[.2,.49],[.21,.53],[.13,.56]],accent);g.add(collar);
    if(type==='p') g.add(orb(.145,.79,main));
    if(type==='b') { g.add(lathe([[.11,.65],[.14,.76],[.12,.88],[.055,1.08],[.015,1.16]],main));g.add(orb(.07,1.15,gold)); }
    if(type==='r') { g.add(lathe([[.13,.65],[.18,.69],[.18,.79],[.22,.83],[.2,.9]],main));const top=new THREE.Mesh(new THREE.CylinderGeometry(.24,.22,.15,8),main);top.position.y=.91;top.castShadow=true;g.add(top);for(let i=0;i<6;i++){const cren=new THREE.Mesh(new THREE.BoxGeometry(.11,.13,.12),accent);const a=i*Math.PI/3;cren.position.set(Math.cos(a)*.19,.99,Math.sin(a)*.19);g.add(cren);} }
    if(type==='q'||type==='k') {g.add(lathe([[.12,.65],[.18,.72],[.14,.85],[.1,.98],[.2,1.02]],main));g.add(orb(.2,1.03,accent));
      if(type==='q'){for(let i=0;i<5;i++){let a=i*Math.PI*2/5;let tip=new THREE.Mesh(new THREE.ConeGeometry(.06,.28,8),gold);tip.position.set(Math.cos(a)*.17,1.23,Math.sin(a)*.17);g.add(tip);const jewel=orb(.045,1.39,gold);jewel.position.x=Math.cos(a)*.17;jewel.position.z=Math.sin(a)*.17;g.add(jewel);}}
      else {const stem=new THREE.Mesh(new THREE.BoxGeometry(.09,.48,.09),gold);stem.position.y=1.33;g.add(stem);const bar=new THREE.Mesh(new THREE.BoxGeometry(.34,.09,.09),gold);bar.position.y=1.39;g.add(bar);}
    }
    if(type==='n') { // cabeça e pescoço esculpidos como volume extrudido
      const shape=new THREE.Shape();shape.moveTo(-.22,.66);shape.lineTo(-.19,1.04);shape.lineTo(-.02,1.22);shape.lineTo(.04,1.03);shape.lineTo(.22,.91);shape.lineTo(.1,.82);shape.lineTo(.06,.67);shape.closePath();
      const geo=new THREE.ExtrudeGeometry(shape,{depth:.2,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:.055,bevelThickness:.06});geo.computeVertexNormals();
      const head=new THREE.Mesh(geo,main);head.position.z=-.1;head.castShadow=true;g.add(head);
      const ear=new THREE.Mesh(new THREE.ConeGeometry(.075,.23,8),accent);ear.position.set(-.12,1.17,0);ear.rotation.z=-.28;g.add(ear);
      const eye=orb(.035,1.02,gold);eye.position.set(.09,1.02,.16);g.add(eye);
    }
    // aro polido na base e um filete especular dão escala de miniatura física
    const ring=new THREE.Mesh(new THREE.TorusGeometry(.235,.025,8,32),gold);ring.rotation.x=Math.PI/2;ring.position.y=.11;g.add(ring);
    fallbackCache[code]=g;
    return g.clone(true);
  }
  let lastSignature='',syncFrame=0,pendingMove=null,moveSequence=0;
  const movingRecords=new Set(),capturingRecords=new Set();
  function modelKey(code){return code[1]+'-'+(code[0]==='w'?'orange':'blue');}
  function squareCoords(sq){
    const i=Array.prototype.indexOf.call(board.children,sq);
    return {r:Number(sq.dataset.r!=null?sq.dataset.r:Math.floor(i/8)),c:Number(sq.dataset.c!=null?sq.dataset.c:i%8)};
  }
  function squareAt(r,c){return board.querySelector('.square[data-r="'+r+'"][data-c="'+c+'"]')||board.children[r*8+c]||null;}
  function pointForSquare(sq){
    const rect=sq.getBoundingClientRect(),canvasRect=canvas.getBoundingClientRect();
    const x=rect.left+rect.width/2-canvasRect.left,y=rect.top+rect.height/2-canvasRect.top;
    const nx=x/renderWidth*2-1,ny=1-y/renderHeight*2;
    raycaster.setFromCamera(new THREE.Vector2(nx,ny),camera);const point=new THREE.Vector3();raycaster.ray.intersectPlane(ground,point);return point;
  }
  function placeAtSquare(group,sq){const p=pointForSquare(sq);group.position.set(p.x,.003,p.z);}
  function signature(){return Array.from(board.querySelectorAll('.square')).map(s=>{const img=s.querySelector('img.piece');return img&&img.dataset.code||'-';}).join('|');}
  function createRecord(sq,code){
    const group=make(code),isModel=Boolean(modelCache[modelKey(code)]),unit=Math.min(sq.offsetWidth,sq.offsetHeight)/67;
    const modelHeight = { p:22, r:20, n:19, b:18, q:18, k:17 };
    const modelWidth = { p:21, r:21, n:20, b:20, q:20, k:20 };
    group.scale.set(isModel?modelWidth[code[1]]:unit*.78,isModel?modelHeight[code[1]]:unit*.48,isModel?modelWidth[code[1]]:unit*.78);
    scene.add(group);return {group,code,square:sq,fallback:!isModel};
  }
  function cancelMoves(){moveSequence++;movingRecords.clear();capturingRecords.forEach(record=>scene.remove(record.group));capturingRecords.clear();}
  function animateRecord(record,fromSquare,toSquare,duration,lift,run,removeAtEnd,onDone){
    if(!duration){placeAtSquare(record.group,toSquare);if(removeAtEnd)scene.remove(record.group);if(onDone)onDone();return;}
    movingRecords.add(record);const start=performance.now();
    function frame(now){
      if(run!==moveSequence)return;
      const raw=Math.min(1,(now-start)/duration),t=raw*raw*(3-2*raw),a=pointForSquare(fromSquare),b=pointForSquare(toSquare);
      record.group.position.set(a.x+(b.x-a.x)*t,.003+Math.sin(Math.PI*t)*lift,a.z+(b.z-a.z)*t);
      renderer.render(scene,camera);
      if(raw<1){requestAnimationFrame(frame);return;}
      movingRecords.delete(record);placeAtSquare(record.group,toSquare);
      if(removeAtEnd)scene.remove(record.group);if(onDone)onDone();renderer.render(scene,camera);
    }
    requestAnimationFrame(frame);
  }
  function popRecord(record,run){
    if(run!==moveSequence)return;
    const target=record.group.scale.clone(),start=performance.now(),duration=180;record.group.visible=true;
    function frame(now){if(run!==moveSequence)return;const t=Math.min(1,(now-start)/duration),e=1-Math.pow(1-t,3),s=.15+e*.85;record.group.scale.set(target.x*s,target.y*s,target.z*s);renderer.render(scene,camera);if(t<1)requestAnimationFrame(frame);else record.group.scale.copy(target);}
    requestAnimationFrame(frame);
  }
  function animateCaptured(record,duration,run){
    if(!duration){scene.remove(record.group);return;}
    capturingRecords.add(record);const start=performance.now(),span=Math.min(420,duration*.55),scale=record.group.scale.clone(),y=record.group.position.y;
    function frame(now){if(run!==moveSequence)return;const t=Math.min(1,(now-start)/span),e=1-Math.pow(1-t,3);record.group.scale.set(scale.x*(1-e*.96),scale.y*(1-e*.96),scale.z*(1-e*.96));record.group.position.y=y+e*.34;record.group.rotation.y+=.12;renderer.render(scene,camera);if(t<1){requestAnimationFrame(frame);return;}capturingRecords.delete(record);scene.remove(record.group);renderer.render(scene,camera);}
    requestAnimationFrame(frame);
  }
  function replaceLoadedModel(key){
    groups.forEach(record=>{
      if(!record.fallback||modelKey(record.code)!==key)return;
      const replacement=createRecord(record.square,record.code);replacement.group.position.copy(record.group.position);replacement.group.visible=record.group.visible;replacement.square=record.square;scene.remove(record.group);groups.set(record.square,replacement);
    });
    renderer.render(scene,camera);
  }
  function syncPieces(forceModelKey){
    if(document.body.dataset.mode!=='x2'||!document.body.classList.contains('x2-3d-active'))return;
    camera.updateMatrixWorld(true);
    const currentSignature=signature();
    if(currentSignature===lastSignature){if(forceModelKey)replaceLoadedModel(forceModelKey);return;}
    const move=pendingMove;pendingMove=null;cancelMoves();
    const squares=Array.from(board.querySelectorAll('.square'));
    const old=new Map(groups),available=new Set(old.values()),next=new Map(),plans=[];
    let promoted=null,primary=null,primaryFrom=null,primaryTo=null,capturedRecord=null;
    if(move&&move.from&&move.to){primaryFrom=squareAt(move.from[0],move.from[1]);primaryTo=squareAt(move.to[0],move.to[1]);primary=primaryFrom&&old.get(primaryFrom);if(primary){available.delete(primary);}const targetWasEmpty=primaryTo&&!old.has(primaryTo);const captureSquare=targetWasEmpty&&move.from[1]!==move.to[1]&&primary&&primary.code[1]==='p'?squareAt(move.from[0],move.to[1]):primaryTo;const possibleCapture=captureSquare&&old.get(captureSquare);if(possibleCapture&&primary&&possibleCapture!==primary&&possibleCapture.code[0]!==primary.code[0]){capturedRecord=possibleCapture;available.delete(capturedRecord);}}
    const castle=move&&move.notation&&move.notation.indexOf('O-O')>=0;
    let rookFrom=null,rookTo=null,rookRecord=null;
    if(castle){const row=move.to[0],kingSide=move.notation.indexOf('O-O-O')<0;rookFrom=squareAt(row,kingSide?7:0);rookTo=squareAt(row,kingSide?5:3);rookRecord=rookFrom&&old.get(rookFrom);if(rookRecord)available.delete(rookRecord);}
    const promotion=Boolean(move&&move.notation&&move.notation.indexOf('=')>=0&&primary&&primaryTo);
    for(const sq of squares){
      const img=sq.querySelector('img.piece'),code=img&&img.dataset.code;if(!code)continue;
      let record=null;
      if(sq===primaryTo&&primary){
        if(promotion){record=createRecord(sq,code);record.group.visible=false;promoted=record;}
        else {record=primary;record.code=code;plans.push({record,from:primaryFrom,to:sq,lift:primary.code[1]==='n'?.72:.14,remove:false});}
      }else if(castle&&sq===rookTo&&rookRecord){record=rookRecord;record.code=code;plans.push({record,from:rookFrom,to:sq,lift:.08,remove:false});}
      else {
        const same=old.get(sq);if(same&&same.code===code&&available.has(same))record=same;
        if(!record){let best=Infinity;const target=squareCoords(sq);for(const candidate of available){if(candidate.code!==code)continue;const pos=squareCoords(candidate.square),dist=Math.abs(target.r-pos.r)+Math.abs(target.c-pos.c);if(dist<best){best=dist;record=candidate;}}}
        if(record)available.delete(record);
      }
      if(!record)record=createRecord(sq,code);
      record.square=sq;next.set(sq,record);
      if(img){img.classList.add('piece-3d-hidden');}
    }
    // Um peão promovido viaja até a casa e dá lugar à nova peça no pouso.
    if(promotion&&primary){plans.push({record:primary,from:primaryFrom,to:primaryTo,lift:.32,remove:true,onDone:()=>popRecord(promoted,moveSequence)});}
    const planned=new Set(plans.map(p=>p.record));
    for(const [sq,record] of next){if(planned.has(record)||record===promoted)continue;placeAtSquare(record.group,sq);}
    for(const record of available){
      if(Number(move&&move.duration)>0) animateCaptured(record,Number(move.duration),moveSequence);
      else scene.remove(record.group);
    }
    groups.clear();for(const [sq,record] of next)groups.set(sq,record);
    lastSignature=currentSignature;
    const run=moveSequence,duration=move&&Number(move.duration)||0;
    if(capturedRecord)animateCaptured(capturedRecord,duration,run);
    if(plans.length){for(const plan of plans)animateRecord(plan.record,plan.from,plan.to,duration,plan.lift,run,plan.remove,plan.onDone);}
    else renderer.render(scene,camera);
  }
  function queueSync(){if(syncFrame)return;syncFrame=requestAnimationFrame(()=>{syncFrame=0;syncPieces();});}
  function rebuild(){syncPieces();}
  function alignModels(){groups.forEach((record,sq)=>{if(!movingRecords.has(record))placeAtSquare(record.group,sq);});}
  let cameraFrame=0;
  function animateCamera(target, duration){
    if(cameraFrame)cancelAnimationFrame(cameraFrame);
    const startAngle=Math.atan2(camera.position.z,Math.max(.001,camera.position.y));
    const endAngle=target?.42:0, orbitRadius=24, started=performance.now();
    function placeAtAngle(angle){camera.position.set(0,Math.cos(angle)*orbitRadius,Math.sin(angle)*orbitRadius);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);alignModels();renderer.render(scene,camera);}
    function step(now){const raw=Math.min(1,(now-started)/duration),t=raw*raw*(3-2*raw);placeAtAngle(startAngle+(endAngle-startAngle)*t);if(raw<1)cameraFrame=requestAnimationFrame(step);else cameraFrame=0;}
    if(duration<10){placeAtAngle(endAngle);return;}
    cameraFrame=requestAnimationFrame(step);
  }
  function transitionCamera(detail){
    const enabled=detail&&detail.mode==='x2'&&detail.view!=='2d';
    canvas.style.display=enabled?'block':'none';
    document.body.classList.toggle('x2-3d-active',Boolean(enabled));
    wrap.classList.toggle('x2-board-frame',Boolean(enabled));
    if(!enabled){cancelMoves();lastSignature='';cameraView='';board.querySelectorAll('.piece-3d-hidden').forEach(img=>img.classList.remove('piece-3d-hidden'));wrap.classList.remove('opponent-view','overhead-view');return;}
    const player=detail&&detail.playerColor,turn=detail&&detail.turn;
    const overhead=detail.view==='2d'||(player==='w'||player==='b' ? player===turn : true);
    const key=overhead?'overhead':'opponent-'+(player==='b'?'b':'w');if(key===cameraView)return;cameraView=key;canvas.dataset.cameraView=key;
    wrap.classList.toggle('opponent-view',!overhead);wrap.classList.toggle('overhead-view',overhead);
    const reduceMotion=document.body.classList.contains('reduced-motion')||window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resize();animateCamera(!overhead,reduceMotion?0:1200);
  }
  function resize(){const rect=board.getBoundingClientRect(),wrapRect=wrap.getBoundingClientRect(),w=rect.width,h=rect.height;if(!w||!h)return;const margin=Math.round(Math.min(w,h)*.15);renderMargin=margin;renderWidth=w+margin*2;renderHeight=h+margin*2;canvas.style.left=(rect.left-wrapRect.left-margin)+'px';canvas.style.top=(rect.top-wrapRect.top-margin)+'px';canvas.style.width=renderWidth+'px';canvas.style.height=renderHeight+'px';canvas.style.transform='none';canvas.style.transformOrigin='50% 50%';renderer.setSize(renderWidth,renderHeight,false);const view=9.8*renderHeight/h;camera.left=-view/2;camera.right=view/2;camera.top=view/2;camera.bottom=-view/2;camera.updateProjectionMatrix();alignModels();rebuild();if(document.body.classList.contains('x2-3d-active'))renderer.render(scene,camera);}
  new MutationObserver(queueSync).observe(board,{childList:true,subtree:true});
  new ResizeObserver(resize).observe(board); window.addEventListener('resize',resize); window.addEventListener('orientationchange',resize); resize();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)rebuild();});
  window.addEventListener('chess3d-refresh',()=>{alignModels();rebuild();renderer.render(scene,camera);});
  window.addEventListener('chess3d-move',e=>{pendingMove=e.detail;});
  window.addEventListener('chess-camera-turn',e=>transitionCamera(e.detail));
  transitionCamera({playerColor:document.body.dataset.mycolor||'spectator',turn:document.body.dataset.turn,mode:document.body.dataset.mode||'classic',view:localStorage.getItem('chess2View')||'2d'});
  [['bishop','b'],['king','k'],['knight','n'],['pawn','p'],['queen','q'],['rook','r']].forEach(([name,code])=>['blue','orange'].forEach(color=>{
    loader.load('./models/chess/'+name+'-'+color+'.glb',gltf=>{remapVertexColors(gltf.scene,color==='orange');modelCache[code+'-'+color]=gltf.scene;canvas.dataset.modelsLoaded=String(Number(canvas.dataset.modelsLoaded||0)+1);syncPieces(code+'-'+color);},undefined,()=>{});
  }));
  document.body.classList.add('webgl-pieces-ready');
})();
