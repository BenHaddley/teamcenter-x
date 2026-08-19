import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const __dirname=path.dirname(fileURLToPath(import.meta.url));
export const derivativePath=process.env.TCX_DERIVATIVE_PATH||path.join(__dirname,'..','data','vault','derivatives');
mkdirSync(derivativePath,{recursive:true});
export const PIPELINE_VERSION='stl-glb-v1';
export const CONVERTER={id:'three-stlloader-gltf-transform',version:'three-0.179.1+gltf-transform-4.2.1'};
const MAX_SOURCE=25*1024*1024,MAX_OUTPUT=50*1024*1024;
const nativeExtensions=new Set(['.glb','.gltf']),convertibleExtensions=new Set(['.stl']);

export function formatCapability(filename){const extension=path.extname(filename||'').toLowerCase();if(nativeExtensions.has(extension))return{mode:'native',extension,converter:null};if(convertibleExtensions.has(extension))return{mode:'convertible',extension,converter:CONVERTER.id};return{mode:'unsupported',extension,converter:null};}
export function cacheKey(sourceFileId,sourceSha256,target='glb'){return createHash('sha256').update(`${sourceFileId}:${sourceSha256}:${target}:${CONVERTER.id}:${CONVERTER.version}:${PIPELINE_VERSION}`).digest('hex');}
export function validateGlb(bytes){if(!bytes||bytes.length<20)throw new Error('Converter produced an empty or truncated GLB.');if(bytes.subarray(0,4).toString('ascii')!=='glTF')throw new Error('Converter output is not a GLB file.');if(bytes.readUInt32LE(4)!==2)throw new Error('Converter output is not glTF 2.0.');if(bytes.readUInt32LE(8)!==bytes.length)throw new Error('Converter output has an invalid length header.');return true;}
export function inspectNative(filename,bytes){const ext=path.extname(filename).toLowerCase();if(ext==='.glb'){validateGlb(bytes);return{viewable:true,policy:'native-glb'};}if(ext==='.gltf'){let json;try{json=JSON.parse(bytes.toString('utf8'));}catch{throw new Error('The glTF JSON is malformed.');}const external=[...(json.buffers||[]),...(json.images||[])].map(x=>x.uri).filter(uri=>uri&&!uri.startsWith('data:'));if(external.length)throw new Error('External-resource glTF is unsupported; upload a self-contained glTF or GLB.');return{viewable:true,policy:'self-contained-gltf'};}throw new Error('This format is not natively viewable.');}

function stlToDocument(source){
  if(source.length>MAX_SOURCE)throw new Error('Source exceeds the conversion size limit.');
  const arrayBuffer=source.buffer.slice(source.byteOffset,source.byteOffset+source.byteLength);let geometry;
  try{geometry=new STLLoader().parse(arrayBuffer);}catch{throw new Error('The STL source is malformed or unreadable.');}
  const position=geometry.getAttribute('position'),normal=geometry.getAttribute('normal');if(!position||position.count<3||position.count%3!==0)throw new Error('The STL contains no valid triangle geometry.');
  for(let i=0;i<position.array.length;i++)if(!Number.isFinite(position.array[i]))throw new Error('The STL contains invalid vertex values.');
  const document=new Document(),buffer=document.createBuffer();const primitive=document.createPrimitive().setMode(4).setAttribute('POSITION',document.createAccessor('positions').setType('VEC3').setArray(new Float32Array(position.array)).setBuffer(buffer));
  if(normal)primitive.setAttribute('NORMAL',document.createAccessor('normals').setType('VEC3').setArray(new Float32Array(normal.array)).setBuffer(buffer));
  primitive.setMaterial(document.createMaterial('STL material').setBaseColorFactor([.62,.68,.7,1]).setRoughnessFactor(.7).setMetallicFactor(.1));
  const mesh=document.createMesh('Converted STL').addPrimitive(primitive);document.createScene('Scene').addChild(document.createNode('STL model').setMesh(mesh));geometry.dispose();return document;
}

export async function convertSourceToGlb({filename,source}){
  const capability=formatCapability(filename);if(capability.mode!=='convertible')throw new Error('This format cannot currently be converted locally.');if(capability.extension!=='.stl')throw new Error('No local converter is configured for this format.');
  const before=createHash('sha256').update(source).digest('hex'),document=stlToDocument(source),binary=Buffer.from(await new NodeIO().writeBinary(document));if(binary.length>MAX_OUTPUT)throw new Error('Converted output exceeds the derivative size limit.');validateGlb(binary);const after=createHash('sha256').update(source).digest('hex');if(before!==after)throw new Error('Source integrity check failed during conversion.');return binary;
}

export function storeDerivative(bytes){validateGlb(bytes);const storedName=`${randomBytes(18).toString('hex')}.glb`,finalPath=path.join(derivativePath,storedName),temporary=path.join(derivativePath,`.${storedName}.tmp`);writeFileSync(temporary,bytes,{flag:'wx',mode:0o600});try{renameSync(temporary,finalPath);}catch(error){if(existsSync(temporary))unlinkSync(temporary);throw error;}return{storedName,sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length};}
export function derivativeFile(storedName){if(!/^[a-f0-9]{36}\.glb$/.test(storedName||''))return null;const target=path.join(derivativePath,storedName);return existsSync(target)?target:null;}
export function readSourceFile(vaultPath,storedName){const target=path.join(vaultPath,storedName);if(!existsSync(target))return null;return readFileSync(target);}
