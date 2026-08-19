import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { writeFile } from 'node:fs/promises';

globalThis.FileReader = class FileReader {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then((value) => { this.result=value; this.onloadend?.(); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then((value) => { this.result=`data:${blob.type};base64,${Buffer.from(value).toString('base64')}`; this.onloadend?.(); }); }
};

const root=new THREE.Group();root.name='Gearmotor_Main_Assembly';
const steel=new THREE.MeshStandardMaterial({color:0x58666d,metalness:.72,roughness:.3});
const dark=new THREE.MeshStandardMaterial({color:0x253238,metalness:.65,roughness:.32});
const blue=new THREE.MeshStandardMaterial({color:0x267b91,metalness:.48,roughness:.38});
const alloy=new THREE.MeshStandardMaterial({color:0xaeb9bd,metalness:.82,roughness:.22});
const black=new THREE.MeshStandardMaterial({color:0x151b1e,metalness:.25,roughness:.7});
function mesh(name,geometry,material,position=[0,0,0],rotation=[0,0,0]){const m=new THREE.Mesh(geometry,material);m.name=name;m.position.set(...position);m.rotation.set(...rotation);m.castShadow=true;m.receiveShadow=true;root.add(m);return m}

// Electric motor, oriented along X.
mesh('MotorBody',new THREE.CylinderGeometry(.82,.82,2.35,48),blue,[1.15,1.08,0],[0,0,Math.PI/2]);
mesh('RearEndBell',new THREE.CylinderGeometry(.7,.82,.36,48),steel,[2.48,1.08,0],[0,0,Math.PI/2]);
mesh('FanCover',new THREE.CylinderGeometry(.64,.7,.38,48),dark,[2.84,1.08,0],[0,0,Math.PI/2]);
mesh('FrontEndBell',new THREE.CylinderGeometry(.7,.82,.34,48),steel,[-.17,1.08,0],[0,0,Math.PI/2]);
for(let x=.15;x<2.3;x+=.18)mesh(`CoolingFin_${x.toFixed(2)}`,new THREE.TorusGeometry(.86,.035,8,40),steel,[x,1.08,0],[0,Math.PI/2,0]);
for(let i=0;i<10;i++){const angle=i*Math.PI*2/10;mesh(`FanVent_${i+1}`,new THREE.BoxGeometry(.06,.24,.035),black,[3.035,1.08+Math.cos(angle)*.42,Math.sin(angle)*.42],[angle,0,0])}

// Gearbox and output side.
mesh('GearboxHousing',new THREE.BoxGeometry(1.75,2.15,2.15),steel,[-1.38,1.02,0]);
mesh('GearboxTopCrown',new THREE.CylinderGeometry(.96,.96,.48,48),steel,[-1.38,2.1,0],[Math.PI/2,0,0]);
mesh('InputFlange',new THREE.CylinderGeometry(.72,.72,.22,48),alloy,[-.42,1.08,0],[0,0,Math.PI/2]);
mesh('OutputFlange',new THREE.CylinderGeometry(.68,.68,.25,48),alloy,[-2.38,1.02,0],[0,0,Math.PI/2]);
mesh('OutputShaft',new THREE.CylinderGeometry(.28,.28,1.28,40),alloy,[-3.13,1.02,0],[0,0,Math.PI/2]);
mesh('ShaftKey',new THREE.BoxGeometry(.72,.1,.18),dark,[-3.18,1.28,0]);
for(let i=0;i<8;i++){const a=i*Math.PI/4;mesh(`FlangeBolt_${i+1}`,new THREE.CylinderGeometry(.07,.07,.12,16),dark,[-2.55,1.02+Math.cos(a)*.49,Math.sin(a)*.49],[0,0,Math.PI/2])}

// Feet, mounting holes, oil plugs and electrical terminal box.
for(const z of [-.72,.72]){mesh(`MountingFoot_${z}`,new THREE.BoxGeometry(2.15,.2,.55),steel,[-1.2,-.16,z]);mesh(`FootPad_${z}`,new THREE.BoxGeometry(.62,.12,.72),steel,[-1.75,-.3,z])}
mesh('TerminalBox',new THREE.BoxGeometry(.9,.5,.72),dark,[1.15,2.02,.15]);
mesh('TerminalBoxCover',new THREE.BoxGeometry(.82,.07,.64),alloy,[1.15,2.3,.15]);
mesh('CableGland',new THREE.CylinderGeometry(.13,.16,.32,24),black,[1.15,2.02,.68],[Math.PI/2,0,0]);
mesh('OilFillPlug',new THREE.CylinderGeometry(.1,.12,.18,20),dark,[-1.75,2.28,0]);
mesh('DrainPlug',new THREE.CylinderGeometry(.09,.09,.14,20),dark,[-1.75,-.12,0]);

root.rotation.y=-.18;root.position.y=.3;
const scene=new THREE.Scene();scene.name='Gearmotor_Product';scene.add(root);
const bytes=await new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:true});
await writeFile(process.argv[2]||'/tmp/gearmotor-main-assembly.glb',Buffer.from(bytes));
