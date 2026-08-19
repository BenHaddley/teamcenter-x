import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href='/model-viewer.css';document.head.appendChild(stylesheet);

const TOKEN = 'tcx_session_token';

class TcxModelViewer {
  constructor(host) { this.host=host; this.model=null; this.gridVisible=true; this.buildUi(); this.initScene(); }
  buildUi() {
    this.host.innerHTML=`<div class="model-toolbar"><button data-viewer-action="reset">⌂ Reset</button><button data-viewer-action="fit">Fit</button><button data-viewer-action="grid" aria-pressed="true">Grid</button></div><div class="model-canvas"></div><div class="model-status" role="status">Open a GLB/glTF CAD dataset to view it.</div><dl class="model-metadata hidden"></dl>`;
    this.canvasHost=this.host.querySelector('.model-canvas');this.status=this.host.querySelector('.model-status');this.metadata=this.host.querySelector('.model-metadata');
    this.host.querySelector('[data-viewer-action="reset"]').onclick=()=>this.resetCamera();this.host.querySelector('[data-viewer-action="fit"]').onclick=()=>this.fitToView();
    this.host.querySelector('[data-viewer-action="grid"]').onclick=event=>{this.gridVisible=!this.gridVisible;this.grid.visible=this.gridVisible;event.currentTarget.setAttribute('aria-pressed',String(this.gridVisible))};
  }
  initScene() {
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color(0xe7edef);this.camera=new THREE.PerspectiveCamera(45,1,.01,10000);
    this.renderer=new THREE.WebGLRenderer({antialias:true});this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.canvasHost.appendChild(this.renderer.domElement);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);this.controls.enableDamping=true;this.controls.screenSpacePanning=true;
    this.scene.add(new THREE.HemisphereLight(0xffffff,0x52636c,2.2));const key=new THREE.DirectionalLight(0xffffff,2.5);key.position.set(4,7,5);this.scene.add(key);
    this.grid=new THREE.GridHelper(20,20,0x557780,0xa9b9bd);this.scene.add(this.grid);this.resetCamera();this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(this.canvasHost);
    const render=()=>{this.animationFrame=requestAnimationFrame(render);this.controls.update();this.renderer.render(this.scene,this.camera)};render();
  }
  resize(){const width=Math.max(this.canvasHost.clientWidth,1),height=Math.max(this.canvasHost.clientHeight,1);this.camera.aspect=width/height;this.camera.updateProjectionMatrix();this.renderer.setSize(width,height,false)}
  resetCamera(){this.camera.position.set(4,3,6);this.controls.target.set(0,0,0);this.controls.update()}
  fitToView(){if(!this.model)return this.resetCamera();const box=new THREE.Box3().setFromObject(this.model);if(box.isEmpty())return;const sphere=box.getBoundingSphere(new THREE.Sphere()),distance=Math.max(sphere.radius*2.8,.1);this.controls.target.copy(sphere.center);this.camera.position.copy(sphere.center).add(new THREE.Vector3(distance,distance*.65,distance));this.camera.near=Math.max(distance/1000,.001);this.camera.far=Math.max(distance*100,100);this.camera.updateProjectionMatrix();this.controls.update();this.grid.position.y=box.min.y}
  disposeModel(){if(!this.model)return;this.scene.remove(this.model);this.model.traverse(object=>{object.geometry?.dispose();const materials=Array.isArray(object.material)?object.material:object.material?[object.material]:[];materials.forEach(material=>{Object.values(material).forEach(value=>value?.isTexture&&value.dispose());material.dispose()})});this.model=null}
  clear(){this.disposeModel();this.metadata.classList.add('hidden');this.status.className='model-status';this.status.textContent='No viewable model loaded.';this.renderer.renderLists.dispose()}
  async load({datasetId,datasetName,file,downloadUrl}) {
    this.disposeModel();this.metadata.classList.add('hidden');if(!/\.(glb|gltf)$/i.test(file.original_name))return this.setError('Unsupported format. The 3D viewer accepts GLB and glTF files.');this.status.className='model-status loading';this.status.textContent=`Loading ${file.original_name}…`;
    try {
      const response=await fetch(downloadUrl||`/api/dataset-files/${file.id}/download`,{headers:{Authorization:`Bearer ${localStorage.getItem(TOKEN)||''}`}});
      if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.error||({403:'You do not have permission to read this dataset.',404:'The model file was not found.',410:'The model file is missing from the vault.'}[response.status])||`File request failed (${response.status}).`)}
      const total=Number(response.headers.get('content-length'))||file.size_bytes||0,reader=response.body?.getReader();let received=0;const chunks=[];
      if(reader){while(true){const {done,value}=await reader.read();if(done)break;chunks.push(value);received+=value.length;this.status.textContent=total?`Loading ${file.original_name}… ${Math.min(100,Math.round(received/total*100))}%`:`Loading ${file.original_name}… ${received} bytes`}}
      const bytes=reader?await new Blob(chunks).arrayBuffer():await response.arrayBuffer(),source=/\.gltf$/i.test(file.original_name)?new TextDecoder().decode(bytes):bytes;
      const gltf=await new Promise((resolve,reject)=>new GLTFLoader().parse(source,'',resolve,reject));this.model=gltf.scene;this.scene.add(this.model);this.fitToView();
      let meshes=0,triangles=0;this.model.traverse(o=>{if(o.isMesh){meshes++;triangles+=o.geometry.index?o.geometry.index.count/3:(o.geometry.attributes.position?.count||0)/3}});
      this.status.className='model-status ready';this.status.textContent=`${file.original_name} loaded`;this.metadata.innerHTML=`<dt>Dataset</dt><dd>${this.escape(datasetName)} (#${datasetId})</dd><dt>File</dt><dd>${this.escape(file.original_name)} · v${file.version}</dd><dt>Size</dt><dd>${this.formatBytes(file.size_bytes)}</dd><dt>Scene</dt><dd>${meshes} meshes · ${Math.round(triangles).toLocaleString()} triangles</dd><dt>SHA-256</dt><dd title="${file.sha256}">${file.sha256.slice(0,16)}…</dd>`;this.metadata.classList.remove('hidden');
    } catch(error){this.disposeModel();this.setError(error?.message||'The model could not be rendered.')}
  }
  setError(message){this.status.className='model-status error';this.status.textContent=message}
  formatBytes(bytes){return bytes<1048576?`${(bytes/1024).toFixed(1)} KB`:`${(bytes/1048576).toFixed(1)} MB`}
  escape(value){const span=document.createElement('span');span.textContent=String(value??'');return span.innerHTML}
  dispose(){this.disposeModel();cancelAnimationFrame(this.animationFrame);this.resizeObserver.disconnect();this.controls.dispose();this.renderer.dispose();this.renderer.forceContextLoss()}
}

const host=document.querySelector('.viewer');if(host){window.tcxModelViewer=new TcxModelViewer(host);window.dispatchEvent(new CustomEvent('tcx-model-viewer-ready'))}
