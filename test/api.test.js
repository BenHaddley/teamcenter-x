import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let server; let base; let token; let testDir;
before(async () => {
  testDir = mkdtempSync(path.join(tmpdir(), 'tcx-test-'));
  process.env.TCX_DATABASE_PATH = path.join(testDir, 'test.db');
  process.env.TCX_VAULT_PATH = path.join(testDir, 'vault');
  process.env.TCX_DERIVATIVE_PATH = path.join(testDir, 'derivatives');
  const { app } = await import('../server/index.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/api/auth/login`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({username:'ed',password:'password'}) });
  assert.equal(response.status, 200); token = (await response.json()).token;
});
after(() => new Promise((resolve) => server.close(() => { rmSync(testDir, {recursive:true,force:true}); resolve(); })));
const request = (path, options={}) => fetch(`${base}${path}`, { ...options, headers:{authorization:`Bearer ${token}`,'content-type':'application/json',...(options.headers||{})} });
async function loginAs(username){const response=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:'password'})});assert.equal(response.status,200);return(await response.json()).token}
const asToken = (userToken,path,options={}) => fetch(`${base}${path}`,{...options,headers:{authorization:`Bearer ${userToken}`,'content-type':'application/json',...(options.headers||{})}});

test('protected APIs reject anonymous requests', async () => {
  assert.equal((await fetch(`${base}/api/items`)).status, 401);
});

test('search returns paginated item results', async () => {
  const response = await request('/api/items?q=Gearmotor&limit=3'); const body = await response.json();
  assert.equal(response.status, 200); assert.ok(body.total >= 1); assert.ok(body.items.length <= 3); assert.equal(body.limit, 3);
});

test('item detail includes revisions, datasets, BOM, and audit history', async () => {
  const response = await request('/api/items/000970'); const body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.item.item_id, '000970');
  assert.ok(Array.isArray(body.revisions)); assert.ok(Array.isArray(body.datasets)); assert.ok(Array.isArray(body.bom)); assert.ok(Array.isArray(body.history));
});

test('where-used resolves reverse BOM relationships', async () => {
  const response = await request('/api/items/000971/where-used'); const body = await response.json();
  assert.equal(response.status, 200); assert.ok(body.whereUsed.some(row => row.item_id === '000970'));
});

test('item creation validates identifiers before mutation', async () => {
  const response = await request('/api/items', {method:'POST',body:JSON.stringify({itemId:'!',name:''})});
  assert.equal(response.status, 400);
});

test('item, revision, and BOM mutations persist with lifecycle protection', async () => {
  let response = await request('/api/items', {method:'POST',body:JSON.stringify({itemId:'TEST-100',name:'Test Assembly',kind:'Assembly',material:'Steel'})});
  assert.equal(response.status,201);
  response = await request('/api/items/TEST-100',{method:'PATCH',body:JSON.stringify({name:'Updated Test Assembly',description:'API test'})});
  assert.equal(response.status,200); assert.equal((await response.json()).item.name,'Updated Test Assembly');
  response = await request('/api/items/TEST-100/revisions',{method:'POST',body:'{}'}); assert.equal(response.status,201); assert.equal((await response.json()).revision.revision,'B');
  response = await request('/api/items/TEST-100/revisions/B/bom',{method:'POST',body:JSON.stringify({childItemId:'000971',childRevision:'A',quantity:2,findNumber:'10'})});
  assert.equal(response.status,201); const lineId=(await response.json()).line.id;
  response = await request(`/api/items/TEST-100/revisions/B/bom/${lineId}`,{method:'PATCH',body:JSON.stringify({quantity:3,findNumber:'20A'})}); assert.equal(response.status,200); let updatedLine=(await response.json()).line; assert.equal(updatedLine.quantity,3); assert.equal(updatedLine.find_number,'20A');
  response = await request(`/api/items/TEST-100/revisions/B/bom/${lineId}`,{method:'PATCH',body:JSON.stringify({quantity:0})}); assert.equal(response.status,400);
  response = await request('/api/items/000971/where-used'); assert.ok((await response.json()).whereUsed.some(row=>row.item_id==='TEST-100'));
  response = await request(`/api/items/TEST-100/revisions/B/bom/${lineId}`,{method:'DELETE'}); assert.equal(response.status,204);
  response = await request('/api/items/000970/revisions/A/bom',{method:'POST',body:JSON.stringify({childItemId:'000971',childRevision:'A'})}); assert.equal(response.status,409);
});

test('CAD workflow resolves revision rules, reserves working revisions, classifies datasets, and deep-copies CAD on revise', async()=>{
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'CAD-100',name:'CAD Workflow Assembly',kind:'Assembly'})});assert.equal(response.status,201);
  response=await request('/api/items/CAD-100/revisions/A/reserve',{method:'POST',body:'{}'});assert.equal(response.status,200);assert.ok((await response.json()).revision.reserved_by);
  const engineerToken=await loginAs('engineer');
  response=await asToken(engineerToken,'/api/items/CAD-100/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/gltf-binary','x-file-name':'cad-workflow.glb','x-dataset-name':'CAD workflow visualization','x-dataset-kind':'CAD Model'},body:Buffer.from('glTF-test')});assert.equal(response.status,409,'another user cannot mutate a reserved revision');
  response=await asToken(engineerToken,'/api/items/CAD-100/revisions/A/check-in',{method:'POST',body:'{}'});assert.equal(response.status,403);
  response=await request('/api/items/CAD-100/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/gltf-binary','x-file-name':'cad-workflow.glb','x-dataset-name':'CAD workflow visualization','x-dataset-kind':'CAD Model'},body:Buffer.from('glTF-test')});assert.equal(response.status,201);let dataset=(await response.json()).dataset;assert.equal(dataset.cad_role,'Visualization');assert.equal(dataset.relation_type,'IMAN_Rendering');
  response=await request('/api/items/CAD-100/revisions/A/check-in',{method:'POST',body:'{}'});assert.equal(response.status,200);assert.equal((await response.json()).revision.reserved_by,null);
  const managerToken=await loginAs('manager');response=await asToken(managerToken,'/api/items/CAD-100/revisions/A/status',{method:'PATCH',body:JSON.stringify({status:'In Review'})});assert.equal(response.status,200);response=await asToken(managerToken,'/api/items/CAD-100/revisions/A/status',{method:'PATCH',body:JSON.stringify({status:'Released'})});assert.equal(response.status,200);
  response=await request('/api/items/CAD-100/revisions',{method:'POST',body:JSON.stringify({copyCadDatasets:true})});assert.equal(response.status,201);const revision=(await response.json()).revision;assert.equal(revision.revision,'B');assert.equal(revision.deepCopy.datasets,1);assert.equal(revision.deepCopy.files,1);
  response=await request('/api/items/CAD-100?rule=Latest%20Working');let body=await response.json();assert.equal(body.currentRevision.revision,'B');assert.equal(body.revisionRule,'Latest Working');
  response=await request('/api/items/CAD-100?rule=Latest%20Released');body=await response.json();assert.equal(body.currentRevision.revision,'A');assert.equal(body.revisionRule,'Latest Released');
  response=await request('/api/items/CAD-100?revision=B');body=await response.json();assert.equal(body.currentRevision.revision,'B');assert.equal(body.revisionRule,'Precise');
  response=await request('/api/items/CAD-100/revisions/B/datasets');dataset=(await response.json()).datasets[0];assert.equal(dataset.source_dataset_id>0,true);assert.equal(dataset.files.length,1);assert.equal(dataset.files[0].sha256.length,64);
});

test('schedule projects and tasks persist through validated CRUD and filters', async () => {
  let response=await request('/api/schedules/projects',{method:'POST',body:JSON.stringify({name:'API Delivery Project',description:'Schedule integration test'})});
  assert.equal(response.status,201);const project=(await response.json()).project;assert.match(project.project_id,/^PRJ-/);
  response=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({title:'Validate release plan',description:'Exercise persistent scheduling',projectId:project.project_id,assignee:'engineer',status:'In Progress',startDate:'2026-09-02',endDate:'2026-09-08',progress:35,priority:'High',milestone:true})});
  assert.equal(response.status,201);let task=(await response.json()).task;assert.match(task.task_id,/^TASK-/);assert.equal(task.project_code,project.project_id);assert.equal(task.assignee_username,'engineer');assert.equal(task.progress,35);assert.equal(task.milestone,1);
  response=await request(`/api/schedules/tasks/${task.task_id}`);assert.equal(response.status,200);assert.equal((await response.json()).task.name,'Validate release plan');
  response=await request(`/api/schedules/tasks/${task.task_id}`,{method:'PATCH',body:JSON.stringify({title:'Validate updated release plan',status:'Completed',progress:80,endDate:'2026-09-09'})});
  assert.equal(response.status,200);task=(await response.json()).task;assert.equal(task.name,'Validate updated release plan');assert.equal(task.status,'Completed');assert.equal(task.progress,100);assert.equal(task.description,'Exercise persistent scheduling');
  response=await request(`/api/schedules/tasks?project=${project.project_id}&status=Completed&assignee=engineer`);let tasks=(await response.json()).tasks;assert.ok(tasks.some(row=>row.task_id===task.task_id));
  response=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({title:'Invalid calendar date',projectId:project.project_id,startDate:'2026-02-30'})});assert.equal(response.status,400);
  response=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({title:'Invalid range',projectId:project.project_id,startDate:'2026-09-10',endDate:'2026-09-01'})});assert.equal(response.status,400);
  response=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({title:'Missing assignee',projectId:project.project_id,assignee:'does-not-exist'})});assert.equal(response.status,404);
  response=await request(`/api/schedules/tasks/${task.task_id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/schedules/tasks/${task.task_id}`);assert.equal(response.status,404);
  response=await request(`/api/schedules/tasks?project=${project.project_id}`);tasks=(await response.json()).tasks;assert.ok(!tasks.some(row=>row.task_id===task.task_id));
});

test('task dependencies persist, expose conflicts, preserve history, and prevent invalid graphs', async () => {
  let response=await request('/api/schedules/projects',{method:'POST',body:JSON.stringify({name:'Dependency Graph Project'})});assert.equal(response.status,201);const project=(await response.json()).project;
  const createTask=async(title,startDate,endDate,projectId=project.project_id)=>{const created=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({title,projectId,startDate,endDate})});assert.equal(created.status,201);return(await created.json()).task};
  const a=await createTask('Dependency A','2026-09-01','2026-09-10'),b=await createTask('Dependency B','2026-09-05','2026-09-12'),c=await createTask('Dependency C','2026-09-13','2026-09-15'),d=await createTask('Dependency D','2026-09-16','2026-09-18');
  const add=async(successor,predecessor,type='Finish-to-Start')=>request(`/api/schedules/tasks/${successor.task_id}/dependencies`,{method:'POST',body:JSON.stringify({predecessorTaskId:predecessor.task_id,type})});
  response=await add(b,a);assert.equal(response.status,201);const ab=(await response.json()).dependency;assert.equal(ab.conflict,true);assert.equal(ab.predecessor_task_id,a.task_id);assert.equal(ab.successor_task_id,b.task_id);
  response=await add(c,b);assert.equal(response.status,201);response=await add(d,c);assert.equal(response.status,201);response=await add(c,a);assert.equal(response.status,201);
  response=await request(`/api/schedules/tasks/${b.task_id}/dependencies`);let graph=await response.json();assert.ok(graph.predecessors.some(edge=>edge.id===ab.id&&edge.conflict));assert.ok(graph.successors.some(edge=>edge.successor_task_id===c.task_id));
  response=await request(`/api/schedules/tasks/${a.task_id}`);assert.ok((await response.json()).dependencies.successors.some(edge=>edge.successor_task_id===b.task_id));
  response=await request(`/api/schedules/tasks?project=${project.project_id}`);const schedule=await response.json();assert.ok(schedule.dependencies.some(edge=>edge.id===ab.id));
  response=await add(b,a);assert.equal(response.status,409);assert.match((await response.json()).error,/already exists/i);
  response=await add(a,a);assert.equal(response.status,400);assert.match((await response.json()).error,/itself/i);
  response=await request(`/api/schedules/tasks/${b.task_id}/dependencies`,{method:'POST',body:JSON.stringify({predecessorTaskId:'TASK-MISSING'})});assert.equal(response.status,404);
  response=await request('/api/schedules/tasks/TASK-MISSING/dependencies',{method:'POST',body:JSON.stringify({predecessorTaskId:a.task_id})});assert.equal(response.status,404);
  response=await add(b,c,'Start-to-Start');assert.equal(response.status,400);assert.match((await response.json()).error,/invalid dependency type/i);
  response=await add(a,b);assert.equal(response.status,409);assert.match((await response.json()).error,/cycle/i);
  response=await add(a,d);assert.equal(response.status,409);assert.match((await response.json()).error,/cycle/i);
  response=await request(`/api/schedules/tasks/${a.task_id}`,{method:'PATCH',body:JSON.stringify({endDate:'2026-09-04'})});assert.equal(response.status,200);
  response=await request(`/api/schedules/tasks/${b.task_id}/dependencies`);graph=await response.json();assert.equal(graph.predecessors.find(edge=>edge.id===ab.id).conflict,false);
  response=await request('/api/schedules/projects',{method:'POST',body:JSON.stringify({name:'Other Dependency Project'})});const otherProject=(await response.json()).project;const other=await createTask('Other project task','2026-09-01','2026-09-02',otherProject.project_id);
  response=await add(b,other);assert.equal(response.status,400);assert.match((await response.json()).error,/same project/i);
  response=await request(`/api/schedules/tasks/${b.task_id}`,{method:'PATCH',body:JSON.stringify({projectId:otherProject.project_id})});assert.equal(response.status,409);
  response=await request(`/api/schedules/tasks/${a.task_id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/schedules/tasks/${b.task_id}/dependencies`);graph=await response.json();const historical=graph.predecessors.find(edge=>edge.id===ab.id);assert.ok(historical);assert.equal(historical.active,false);assert.ok(historical.predecessor_archived_at);
  response=await add(other,a);assert.equal(response.status,409);assert.match((await response.json()).error,/archived/i);
  response=await request(`/api/schedules/tasks/${b.task_id}/dependencies/${ab.id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/schedules/tasks/${b.task_id}/dependencies`);assert.ok(!(await response.json()).predecessors.some(edge=>edge.id===ab.id));
});

test('Gantt feed uses authoritative task dates, milestones, filters, and dependency conflicts', async () => {
  let response=await request('/api/schedules/projects',{method:'POST',body:JSON.stringify({name:'Gantt Integration Project'})});assert.equal(response.status,201);const project=(await response.json()).project;
  const create=async body=>{const result=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({projectId:project.project_id,...body})});assert.equal(result.status,201);return(await result.json()).task};
  const design=await create({title:'Gantt Design',startDate:'2026-11-01',endDate:'2026-11-05',status:'In Progress',progress:40});
  const release=await create({title:'Gantt Release',startDate:'2026-11-04',endDate:'2026-11-04',milestone:true,progress:0});
  response=await request(`/api/schedules/tasks/${release.task_id}/dependencies`,{method:'POST',body:JSON.stringify({predecessorTaskId:design.task_id})});assert.equal(response.status,201);assert.equal((await response.json()).dependency.conflict,true);
  response=await request(`/api/schedules/tasks?project=${project.project_id}&status=In%20Progress`);let feed=await response.json();assert.equal(feed.tasks.length,1);assert.equal(feed.tasks[0].task_id,design.task_id);assert.equal(feed.tasks[0].progress,40);
  response=await request(`/api/schedules/tasks?project=${project.project_id}`);feed=await response.json();assert.equal(feed.tasks.length,2);assert.equal(feed.tasks.find(t=>t.task_id===release.task_id).milestone,1);assert.ok(feed.dependencies.some(edge=>edge.predecessor_task_id===design.task_id&&edge.successor_task_id===release.task_id&&edge.conflict));
  response=await request(`/api/schedules/tasks/${design.task_id}`,{method:'PATCH',body:JSON.stringify({startDate:'2026-10-29',endDate:'2026-11-03'})});assert.equal(response.status,200);let moved=(await response.json()).task;assert.equal(moved.start_date,'2026-10-29');assert.equal(moved.due_date,'2026-11-03');
  response=await request(`/api/schedules/tasks/${design.task_id}`);moved=(await response.json()).task;assert.equal(moved.start_date,'2026-10-29');assert.equal(moved.due_date,'2026-11-03');
  response=await request(`/api/schedules/tasks/${release.task_id}/dependencies`);assert.equal((await response.json()).predecessors[0].conflict,false);
  response=await request(`/api/schedules/tasks/${design.task_id}`,{method:'PATCH',body:JSON.stringify({startDate:'2026-11-10',endDate:'2026-11-02'})});assert.equal(response.status,400);
  response=await request(`/api/schedules/tasks/${design.task_id}`);moved=(await response.json()).task;assert.equal(moved.start_date,'2026-10-29');assert.equal(moved.due_date,'2026-11-03');
  response=await request(`/api/schedules/tasks/${release.task_id}`,{method:'PATCH',body:JSON.stringify({startDate:'2026-11-08',endDate:'2026-11-08'})});assert.equal(response.status,200);assert.equal((await response.json()).task.milestone,1);
  response=await request(`/api/schedules/tasks/${design.task_id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/schedules/tasks?project=${project.project_id}`);feed=await response.json();assert.ok(!feed.tasks.some(t=>t.task_id===design.task_id));assert.equal(feed.dependencies.length,0);
});

test('Board status moves persist without changing shared task fields or relationships', async () => {
  let response=await request('/api/schedules/projects',{method:'POST',body:JSON.stringify({name:'Board Integration Project'})});assert.equal(response.status,201);const project=(await response.json()).project;
  const create=async body=>{const result=await request('/api/schedules/tasks',{method:'POST',body:JSON.stringify({projectId:project.project_id,...body})});assert.equal(result.status,201);return(await result.json()).task};
  const predecessor=await create({title:'Board predecessor',status:'Not Started',startDate:'2026-08-01',endDate:'2026-08-20'});
  const card=await create({title:'Board card',description:'Shared across every schedule view',status:'Not Started',assignee:'engineer',startDate:'2026-08-10',endDate:'2026-08-15',progress:35,priority:'Critical',milestone:true});
  response=await request(`/api/schedules/tasks/${card.task_id}/dependencies`,{method:'POST',body:JSON.stringify({predecessorTaskId:predecessor.task_id})});assert.equal(response.status,201);const dependency=(await response.json()).dependency;assert.equal(dependency.conflict,true);
  response=await request(`/api/schedules/tasks/${card.task_id}`,{method:'PATCH',body:JSON.stringify({status:'In Progress'})});assert.equal(response.status,200);let moved=(await response.json()).task;assert.equal(moved.status,'In Progress');assert.equal(moved.project_code,project.project_id);assert.equal(moved.assignee_username,'engineer');assert.equal(moved.start_date,'2026-08-10');assert.equal(moved.due_date,'2026-08-15');assert.equal(moved.progress,35);assert.equal(moved.priority,'Critical');assert.equal(moved.milestone,1);
  response=await request(`/api/schedules/tasks?project=${project.project_id}&status=In%20Progress&assignee=engineer`);let feed=await response.json();assert.equal(feed.tasks.length,1);assert.equal(feed.tasks[0].task_id,card.task_id);assert.ok(feed.dependencies.some(edge=>edge.id===dependency.id&&edge.conflict));
  response=await request(`/api/schedules/tasks/${card.task_id}/dependencies`);assert.ok((await response.json()).predecessors.some(edge=>edge.id===dependency.id));
  response=await request(`/api/schedules/tasks/${card.task_id}`,{method:'PATCH',body:JSON.stringify({status:'Invented Board Status'})});assert.equal(response.status,400);
  response=await request(`/api/schedules/tasks/${card.task_id}`);moved=(await response.json()).task;assert.equal(moved.status,'In Progress');assert.equal(moved.start_date,'2026-08-10');
  const adminToken=await loginAs('admin');response=await asToken(adminToken,'/api/admin/users',{method:'POST',body:JSON.stringify({username:'board-viewer',password:'password',displayName:'Board Viewer',role:'Viewer'})});assert.equal(response.status,201);const viewerToken=await loginAs('board-viewer');response=await asToken(viewerToken,`/api/schedules/tasks/${card.task_id}`,{method:'PATCH',body:JSON.stringify({status:'Blocked'})});assert.equal(response.status,403);
  response=await request(`/api/schedules/tasks/${card.task_id}`,{method:'PATCH',body:JSON.stringify({status:'Completed'})});assert.equal(response.status,200);moved=(await response.json()).task;assert.equal(moved.status,'Completed');assert.equal(moved.progress,100);assert.equal(moved.project_code,project.project_id);assert.equal(moved.milestone,1);
  response=await request(`/api/schedules/tasks/${card.task_id}`,{method:'DELETE'});assert.equal(response.status,204);response=await request(`/api/schedules/tasks?project=${project.project_id}`);feed=await response.json();assert.ok(!feed.tasks.some(task=>task.task_id===card.task_id));
});

test('dataset vault uploads, versions, previews, downloads, and detects duplicates', async () => {
  const content=Buffer.from('Teamcenter controlled document version one');
  let response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'text/plain','x-file-name':'design-notes.txt','x-dataset-name':'Design notes','x-dataset-kind':'Document'},body:content});
  assert.equal(response.status,201);let body=await response.json();const datasetId=body.dataset.id;const firstFile=body.dataset.files[0];assert.equal(firstFile.version,1);assert.equal(firstFile.size_bytes,content.length);assert.equal(firstFile.sha256.length,64);
  response=await request(`/api/dataset-files/${firstFile.id}/preview`);assert.equal(response.status,200);assert.equal(await response.text(),content.toString());
  response=await request(`/api/dataset-files/${firstFile.id}/download`);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),content);
  response=await request(`/api/datasets/${datasetId}/files`,{method:'POST',headers:{'content-type':'text/plain','x-file-name':'design-notes-v2.txt'},body:Buffer.from('version two')});assert.equal(response.status,201);assert.equal((await response.json()).file.version,2);
  response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'text/plain','x-file-name':'duplicate.txt'},body:content});assert.equal(response.status,201);assert.ok((await response.json()).duplicateOf);
  response=await request('/api/items/000778/revisions/A/datasets');body=await response.json();assert.ok(body.datasets.some(d=>d.id===datasetId&&d.files.length===2));
});

test('dataset vault enforces lifecycle and file-type rules', async () => {
  let response=await request('/api/items/000970/revisions/A/datasets',{method:'POST',headers:{'content-type':'text/plain','x-file-name':'released.txt'},body:Buffer.from('blocked')});assert.equal(response.status,409);
  response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'application/x-msdownload','x-file-name':'unsafe.exe'},body:Buffer.from('blocked')});assert.equal(response.status,415);
});

test('dataset ACL protects metadata and guessed file download URLs', async () => {
  let response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/gltf-binary','x-file-name':'acl-model.glb','x-dataset-name':'ACL model','x-dataset-kind':'CAD Model'},body:Buffer.from('glTF protected fixture')});
  assert.equal(response.status,201);const created=(await response.json()).dataset,file=created.files[0];
  const managerToken=await loginAs('manager');response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Dataset',objectId:created.id,principalType:'Role',principalId:'Engineer',permission:'Read'})});assert.equal(response.status,201);
  response=await request(`/api/datasets/${created.id}`);assert.equal(response.status,403);
  response=await request(`/api/dataset-files/${file.id}/download`);assert.equal(response.status,403);
  response=await request('/api/items/000778/revisions/A/datasets');assert.equal(response.status,200);assert.ok(!(await response.json()).datasets.some(d=>d.id===created.id));
  response=await request('/api/items/000778');assert.equal(response.status,200);assert.ok(!(await response.json()).datasets.some(d=>d.id===created.id));
  const engineerToken=await loginAs('engineer');response=await asToken(engineerToken,`/api/dataset-files/${file.id}/download`);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from('glTF protected fixture'));
});

test('model conversion reports native, convertible and unsupported capabilities', async () => {
  const glb=Buffer.alloc(20);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(20,8);
  let response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/gltf-binary','x-file-name':'native.glb','x-dataset-kind':'CAD Model'},body:glb});const native=(await response.json()).dataset.files[0];
  response=await request(`/api/dataset-files/${native.id}/viewable`);let body=await response.json();assert.equal(response.status,200);assert.equal(body.viewable.status,'Native');assert.equal(body.viewable.conversionRequired,false);
  const stl=Buffer.from('solid triangle\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 0 1 0\n  endloop\n endfacet\nendsolid triangle');
  response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/stl','x-file-name':'triangle.stl','x-dataset-kind':'CAD Model'},body:stl});const convertible=(await response.json()).dataset.files[0];response=await request(`/api/dataset-files/${convertible.id}/viewable`);body=await response.json();assert.equal(body.viewable.capability,'convertible');assert.equal(body.viewable.status,'Available');
  response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/step','x-file-name':'unsupported.step','x-dataset-kind':'CAD Model'},body:Buffer.from('ISO-10303-21;')});const unsupported=(await response.json()).dataset.files[0];response=await request(`/api/dataset-files/${unsupported.id}/viewable`);body=await response.json();assert.equal(body.viewable.status,'Unsupported');response=await request(`/api/dataset-files/${unsupported.id}/viewable`,{method:'POST'});assert.equal(response.status,422);
});

test('STL converts to a persistent validated cached GLB without changing source', async () => {
  const source=Buffer.from('solid safe\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 2 0 0\n   vertex 0 2 0\n  endloop\n endfacet\nendsolid safe'),sourceHash=(await import('node:crypto')).createHash('sha256').update(source).digest('hex');
  let response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/stl','x-file-name':'../ awkward; model.stl','x-dataset-name':'Convertible model','x-dataset-kind':'CAD Model'},body:source});assert.equal(response.status,201);const dataset=(await response.json()).dataset,file=dataset.files[0];assert.equal(file.sha256,sourceHash);
  response=await request(`/api/dataset-files/${file.id}/viewable`,{method:'POST'});assert.equal(response.status,201);let viewable=(await response.json()).viewable;assert.equal(viewable.status,'Ready');assert.equal(viewable.cached,false);assert.equal(viewable.derivative.outputChecksum.length,64);assert.ok(viewable.derivative.outputSize>20);const derivativeId=viewable.derivative.id;
  response=await request(viewable.derivative.downloadUrl);assert.equal(response.status,200);const output=Buffer.from(await response.arrayBuffer());assert.equal(output.subarray(0,4).toString(),'glTF');assert.equal(output.readUInt32LE(4),2);assert.equal(output.readUInt32LE(8),output.length);
  response=await request(`/api/dataset-files/${file.id}/download`);assert.deepEqual(Buffer.from(await response.arrayBuffer()),source);
  response=await request(`/api/dataset-files/${file.id}/viewable`,{method:'POST'});viewable=(await response.json()).viewable;assert.equal(response.status,200);assert.equal(viewable.cached,true);assert.equal(viewable.derivative.id,derivativeId);
  const changed=Buffer.from(source.toString().replace('vertex 2 0 0','vertex 3 0 0'));response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/stl','x-file-name':'changed.stl','x-dataset-kind':'CAD Model'},body:changed});const changedFile=(await response.json()).dataset.files[0];response=await request(`/api/dataset-files/${changedFile.id}/viewable`,{method:'POST'});const changedView=(await response.json()).viewable;assert.equal(response.status,201);assert.notEqual(changedView.derivative.id,derivativeId);assert.notEqual(changedView.derivative.sourceChecksum,file.sha256);
  const {db}=await import('../server/db.js');assert.ok(db.prepare("SELECT 1 FROM audit_events WHERE entity_type='ModelDerivative' AND entity_id=? AND action='COMPLETE'").get(String(derivativeId)));
  response=await fetch(`${base}/api/model-derivatives/${derivativeId}/download`);assert.equal(response.status,401);
  const managerToken=await loginAs('manager');response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Dataset',objectId:dataset.id,principalType:'Role',principalId:'Engineer',permission:'Read'})});assert.equal(response.status,201);const datasetAcl=(await response.json()).entry;response=await request(`/api/model-derivatives/${derivativeId}/download`);assert.equal(response.status,403);response=await request(`/api/dataset-files/${file.id}/download`);assert.equal(response.status,403);const engineerToken=await loginAs('engineer');response=await asToken(engineerToken,`/api/model-derivatives/${derivativeId}/download`);assert.equal(response.status,200);response=await asToken(managerToken,`/api/admin/acl/${datasetAcl.id}`,{method:'DELETE'});assert.equal(response.status,204);response=await request(`/api/model-derivatives/${derivativeId}/download`);assert.equal(response.status,200);response=await request(`/api/dataset-files/${file.id}/download`);assert.equal(response.status,200);
});

test('missing conversion source is reported without publishing a derivative', async () => {
  const source=Buffer.from('solid missing\n facet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 1 0 0\n vertex 0 1 0\n endloop\n endfacet\nendsolid missing');let response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/stl','x-file-name':'missing.stl','x-dataset-kind':'CAD Model'},body:source});const file=(await response.json()).dataset.files[0];const {db}=await import('../server/db.js'),stored=db.prepare('SELECT stored_name FROM dataset_files WHERE id=?').get(file.id).stored_name;unlinkSync(path.join(testDir,'vault',stored));response=await request(`/api/dataset-files/${file.id}/viewable`,{method:'POST'});assert.equal(response.status,410);response=await request(`/api/dataset-files/${file.id}/viewable`);assert.equal(response.status,410);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM model_derivatives WHERE source_file_id=?').get(file.id).n,0);
});

test('malformed STL fails persistently and can be retried without source mutation', async () => {
  const source=Buffer.from('not an STL despite the extension');let response=await request('/api/items/000778/revisions/A/datasets',{method:'POST',headers:{'content-type':'model/stl','x-file-name':'broken.stl','x-dataset-kind':'CAD Model'},body:source});const file=(await response.json()).dataset.files[0];
  response=await request(`/api/dataset-files/${file.id}/viewable`,{method:'POST'});assert.equal(response.status,422);let body=await response.json();assert.equal(body.viewable.status,'Failed');const derivativeId=body.viewable.derivative.id;
  response=await request(`/api/dataset-files/${file.id}/viewable`);body=await response.json();assert.equal(body.viewable.status,'Failed');response=await request(`/api/dataset-files/${file.id}/viewable`,{method:'POST'});assert.equal(response.status,422);body=await response.json();assert.equal(body.viewable.derivative.id,derivativeId);
  response=await request(`/api/dataset-files/${file.id}/download`);assert.deepEqual(Buffer.from(await response.arrayBuffer()),source);
});

test('workflow routes tasks by role and releases the target after final approval', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-100',name:'Workflow Test Part',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/templates');let body=await response.json();assert.equal(response.status,200);const template=body.templates.find(t=>t.name==='Engineering Release');assert.equal(template.steps.length,5);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-100',revision:'A',templateId:template.id})});assert.equal(response.status,201);const instanceId=(await response.json()).instance.id;
  response=await request('/api/workflows/inbox');body=await response.json();const authorTask=body.tasks.find(t=>t.instance_id===instanceId);assert.equal(authorTask.step_name,'Author');
  response=await request(`/api/workflows/tasks/${authorTask.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Ready for engineering'})});assert.equal(response.status,200);
  const engineerToken=await loginAs('engineer');response=await asToken(engineerToken,'/api/workflows/inbox');body=await response.json();const engineeringTask=body.tasks.find(t=>t.instance_id===instanceId);assert.equal(engineeringTask.step_name,'Engineering');
  response=await asToken(engineerToken,`/api/workflows/tasks/${engineeringTask.id}/claim`,{method:'POST',body:'{}'});assert.equal(response.status,200);
  response=await asToken(engineerToken,`/api/workflows/tasks/${engineeringTask.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Design verified'})});assert.equal(response.status,200);
  const managerToken=await loginAs('manager');for(const expected of ['Quality','Release']){response=await asToken(managerToken,'/api/workflows/inbox');body=await response.json();const task=body.tasks.find(t=>t.instance_id===instanceId);assert.equal(task.step_name,expected);response=await asToken(managerToken,`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:`${expected} approved`})});assert.equal(response.status,200)}
  response=await request('/api/items/WF-100');body=await response.json();assert.equal(body.revisions.at(-1).status,'Released');
  response=await request(`/api/workflows/instances/${instanceId}`);body=await response.json();assert.equal(body.instance.status,'Completed');assert.equal(body.instance.tasks.filter(t=>t.status==='Completed').length,4);
});

test('workflow rework returns the revision to In Work', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-REWORK',name:'Rework Test',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-REWORK',revision:'A'})});const instance=(await response.json()).instance;
  response=await request('/api/workflows/inbox');const task=(await response.json()).tasks.find(t=>t.instance_id===instance.id);
  response=await request(`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'rework',comment:'Update required'})});assert.equal((await response.json()).instanceStatus,'Rework');
  response=await request('/api/items/WF-REWORK');assert.equal((await response.json()).revisions.at(-1).status,'In Work');
});

test('workflow delegation reassigns a task and is recorded in its event history', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-DELEGATE',name:'Delegate Test',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-DELEGATE',revision:'A'})});const instance=(await response.json()).instance;
  response=await request('/api/workflows/inbox');const task=(await response.json()).tasks.find(t=>t.instance_id===instance.id);
  response=await request(`/api/workflows/tasks/${task.id}/delegate`,{method:'POST',body:JSON.stringify({toUsername:'engineer',note:'Out of office'})});
  assert.equal(response.status,200);assert.equal((await response.json()).task.assignee_name,'Erin Engineer');
  const engineerToken=await loginAs('engineer');
  response=await asToken(engineerToken,`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Delegated approval'})});
  assert.equal(response.status,200);
  response=await request(`/api/workflows/tasks/${task.id}/events`);const events=(await response.json()).events;
  assert.ok(events.some(e=>e.event_type==='Delegate'&&e.to_name==='Erin Engineer'&&e.note==='Out of office'));
});

test('workflow escalation requires a manager and is recorded in history', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-ESCALATE',name:'Escalate Test',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-ESCALATE',revision:'A'})});const instance=(await response.json()).instance;
  response=await request('/api/workflows/inbox');const task=(await response.json()).tasks.find(t=>t.instance_id===instance.id);
  response=await request(`/api/workflows/tasks/${task.id}/escalate`,{method:'POST',body:JSON.stringify({toUsername:'manager',reason:'No response in 2 days'})});
  assert.equal(response.status,403);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,`/api/workflows/tasks/${task.id}/escalate`,{method:'POST',body:JSON.stringify({toUsername:'manager',reason:'No response in 2 days'})});
  assert.equal(response.status,200);assert.equal((await response.json()).task.assignee_name,'Morgan Manager');
  response=await request(`/api/workflows/tasks/${task.id}/events`);assert.ok((await response.json()).events.some(e=>e.event_type==='Escalate'&&e.note==='No response in 2 days'));
});

test('workflow due dates classify tasks as overdue or upcoming', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-DUE',name:'Due Date Test',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-DUE',revision:'A',dueDate:'2020-01-01'})});const instance=(await response.json()).instance;
  response=await request('/api/workflows/inbox');const task=(await response.json()).tasks.find(t=>t.instance_id===instance.id);
  assert.equal(task.due_status,'Overdue');
  response=await request(`/api/workflows/tasks/${task.id}/due-date`,{method:'PATCH',body:JSON.stringify({dueDate:'not-a-date'})});
  assert.equal(response.status,400);
  const future=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  response=await request(`/api/workflows/tasks/${task.id}/due-date`,{method:'PATCH',body:JSON.stringify({dueDate:future})});
  assert.equal(response.status,200);assert.equal((await response.json()).task.due_status,'Upcoming');
});

test('workflow branching routes rejection and rework down two different paths', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-BRANCH-A',name:'Branch Reject',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-BRANCH-A',revision:'A'})});const instanceA=(await response.json()).instance;
  response=await request('/api/workflows/inbox');let task=(await response.json()).tasks.find(t=>t.instance_id===instanceA.id);
  response=await request(`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});assert.equal(response.status,200);
  const engineerToken=await loginAs('engineer');
  response=await asToken(engineerToken,'/api/workflows/inbox');task=(await response.json()).tasks.find(t=>t.instance_id===instanceA.id);assert.equal(task.step_name,'Engineering');
  response=await asToken(engineerToken,`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'reject',comment:'Not viable'})});
  assert.equal((await response.json()).instanceStatus,'Rejected');
  response=await request(`/api/workflows/instances/${instanceA.id}`);let body=await response.json();
  assert.equal(body.instance.status,'Rejected');
  assert.ok(!body.instance.tasks.some(t=>['Quality','Release'].includes(t.step_name)&&t.status==='Open'));

  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'WF-BRANCH-B',name:'Branch Rework',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/workflows/instances',{method:'POST',body:JSON.stringify({itemId:'WF-BRANCH-B',revision:'A'})});const instanceB=(await response.json()).instance;
  response=await request('/api/workflows/inbox');task=(await response.json()).tasks.find(t=>t.instance_id===instanceB.id);
  response=await request(`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});assert.equal(response.status,200);
  response=await asToken(engineerToken,'/api/workflows/inbox');task=(await response.json()).tasks.find(t=>t.instance_id===instanceB.id);
  response=await asToken(engineerToken,`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'rework',comment:'Needs more detail'})});
  assert.equal(response.status,200);
  response=await request('/api/workflows/inbox');task=(await response.json()).tasks.find(t=>t.instance_id===instanceB.id);assert.equal(task.step_name,'Rework Notice');
  response=await request(`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Updated'})});assert.equal(response.status,200);
  response=await asToken(engineerToken,'/api/workflows/inbox');task=(await response.json()).tasks.find(t=>t.instance_id===instanceB.id);assert.equal(task.step_name,'Engineering');
  response=await asToken(engineerToken,`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Looks good now'})});assert.equal(response.status,200);
  const managerToken=await loginAs('manager');
  for(const expected of ['Quality','Release']){response=await asToken(managerToken,'/api/workflows/inbox');task=(await response.json()).tasks.find(t=>t.instance_id===instanceB.id);assert.equal(task.step_name,expected);response=await asToken(managerToken,`/api/workflows/tasks/${task.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:`${expected} approved`})});assert.equal(response.status,200)}
  response=await request('/api/items/WF-BRANCH-B');body=await response.json();assert.equal(body.revisions.at(-1).status,'Released');
});

test('change management persists related revisions, calculates impact, and routes approval', async () => {
  let response=await request('/api/changes',{method:'POST',body:JSON.stringify({type:'Change Request',title:'Update torque arm material',description:'Review the material change',reason:'Field feedback',priority:'High'})});assert.equal(response.status,201);let body=await response.json();const changeId=body.change.change_id;
  response=await request(`/api/changes/${changeId}/items`,{method:'POST',body:JSON.stringify({itemId:'000971',revision:'A',relationType:'Affected',disposition:'Revise'})});assert.equal(response.status,201);
  response=await request(`/api/changes/${changeId}/items`,{method:'POST',body:JSON.stringify({itemId:'000745',revision:'A',relationType:'Solution',disposition:'Replace'})});assert.equal(response.status,201);
  response=await request(`/api/changes/${changeId}/impact`);body=await response.json();assert.equal(body.impact.summary.affected,1);assert.ok(body.impact.nodes.some(n=>n.itemId==='000970'&&n.relationship==='Where Used'));
  response=await request(`/api/changes/${changeId}/submit`,{method:'POST',body:'{}'});assert.equal(response.status,200);assert.equal((await response.json()).change.status,'In Review');
  const engineerToken=await loginAs('engineer');response=await asToken(engineerToken,'/api/changes/reviews/inbox');body=await response.json();const engineering=body.reviews.find(r=>r.public_id===changeId);assert.equal(engineering.name,'Engineering Review');
  response=await asToken(engineerToken,`/api/changes/reviews/${engineering.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Impact understood'})});assert.equal(response.status,200);
  const managerToken=await loginAs('manager');response=await asToken(managerToken,'/api/changes/reviews/inbox');body=await response.json();const quality=body.reviews.find(r=>r.public_id===changeId);assert.equal(quality.name,'Quality Approval');
  response=await asToken(managerToken,`/api/changes/reviews/${quality.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'Quality approved'})});body=await response.json();assert.equal(body.status,'Approved');
  response=await request(`/api/changes/${changeId}`);body=await response.json();assert.equal(body.change.status,'Approved');assert.equal(body.change.reviews.filter(r=>r.status==='Completed').length,2);
});

test('change submission requires an affected revision', async () => {
  let response=await request('/api/changes',{method:'POST',body:JSON.stringify({type:'Problem Report',title:'Unscoped issue'})});const changeId=(await response.json()).change.change_id;
  response=await request(`/api/changes/${changeId}/submit`,{method:'POST',body:'{}'});assert.equal(response.status,409);
});

test('change management supports implementation, comparison, and closure with completeness validation', async () => {
  let response=await request('/api/changes',{method:'POST',body:JSON.stringify({type:'Change Request',title:'Material upgrade',priority:'High'})});
  assert.equal(response.status,201);const changeId=(await response.json()).change.change_id;
  response=await request(`/api/changes/${changeId}/items`,{method:'POST',body:JSON.stringify({itemId:'000778',revision:'A',relationType:'Affected',disposition:'Revise'})});
  assert.equal(response.status,201);let items=(await response.json()).change.items;const relationId=items.find(i=>i.item_id==='000778').relation_id;
  response=await request(`/api/changes/${changeId}/items`,{method:'POST',body:JSON.stringify({itemId:'000745',revision:'A',relationType:'Solution',disposition:'Reference'})});
  assert.equal(response.status,201);items=(await response.json()).change.items;const solutionRelationId=items.find(i=>i.item_id==='000745').relation_id;

  response=await request(`/api/changes/${changeId}/items/${relationId}/implement`,{method:'POST',body:'{}'});
  assert.equal(response.status,409);

  response=await request(`/api/changes/${changeId}/submit`,{method:'POST',body:'{}'});assert.equal(response.status,200);
  const engineerToken=await loginAs('engineer');
  response=await asToken(engineerToken,'/api/changes/reviews/inbox');let review=(await response.json()).reviews.find(r=>r.public_id===changeId);
  response=await asToken(engineerToken,`/api/changes/reviews/${review.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});assert.equal(response.status,200);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/changes/reviews/inbox');review=(await response.json()).reviews.find(r=>r.public_id===changeId);
  response=await asToken(managerToken,`/api/changes/reviews/${review.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});assert.equal(response.status,200);
  response=await request(`/api/changes/${changeId}`);assert.equal((await response.json()).change.status,'Approved');

  response=await asToken(managerToken,`/api/changes/${changeId}/close`,{method:'POST',body:'{}'});assert.equal(response.status,409);

  response=await request(`/api/changes/${changeId}/items/${relationId}/implement`,{method:'POST',body:JSON.stringify({updates:{material:'Anodized Aluminum'}})});
  assert.equal(response.status,200);let body=await response.json();assert.equal(body.change.status,'Implementing');
  assert.equal(body.change.items.find(i=>i.relation_id===relationId).implementation_status,'Done');

  response=await request(`/api/changes/${changeId}/compare`);body=await response.json();
  assert.equal(body.comparisons.length,1);assert.ok(body.comparisons[0].changedFields.includes('material'));assert.equal(body.comparisons[0].after.material,'Anodized Aluminum');

  response=await asToken(managerToken,`/api/changes/${changeId}/close`,{method:'POST',body:'{}'});assert.equal(response.status,409);

  response=await request(`/api/changes/${changeId}/items/${solutionRelationId}/implement`,{method:'POST',body:'{}'});assert.equal(response.status,200);
  response=await asToken(managerToken,`/api/changes/${changeId}/close`,{method:'POST',body:'{}'});
  assert.equal(response.status,200);body=await response.json();assert.equal(body.change.status,'Closed');assert.ok(body.change.closed_at);

  response=await request('/api/items/000778');body=await response.json();
  assert.equal(body.revisions.length,2);assert.equal(body.revisions.at(-1).material,'Anodized Aluminum');
});

test('requirements persist, support parent/child hierarchy, and reject circular parents', async () => {
  let response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Parent requirement',type:'Functional',priority:'Must'})});
  assert.equal(response.status,201);const parent=(await response.json()).requirement;assert.match(parent.req_id,/^REQ-\d{4,}$/);
  response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Child requirement',parentReqId:parent.req_id})});
  assert.equal(response.status,201);const child=(await response.json()).requirement;assert.equal(child.parent_id,parent.id);
  response=await request(`/api/requirements/${parent.req_id}`);let body=await response.json();assert.equal(body.requirement.children.length,1);assert.equal(body.requirement.children[0].req_id,child.req_id);
  response=await request(`/api/requirements/${parent.req_id}`,{method:'PATCH',body:JSON.stringify({parentReqId:child.req_id})});
  assert.equal(response.status,409);
});

test('requirement traceability links to items, prevents duplicates, and supports unlink', async () => {
  let response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Traceable requirement'})});
  const req=(await response.json()).requirement;
  response=await request(`/api/requirements/${req.req_id}/links`,{method:'POST',body:JSON.stringify({targetType:'Item',itemId:'000746',revision:'A',relation:'Satisfies'})});
  assert.equal(response.status,201);let body=await response.json();assert.equal(body.links.length,1);const linkId=body.links[0].id;assert.equal(body.links[0].target.label,'000746');
  response=await request(`/api/requirements/${req.req_id}/links`,{method:'POST',body:JSON.stringify({targetType:'Item',itemId:'000746',revision:'A',relation:'Satisfies'})});
  assert.equal(response.status,409);
  response=await request(`/api/requirements/${req.req_id}/links`,{method:'POST',body:JSON.stringify({targetType:'Item',itemId:'999999',revision:'A',relation:'Satisfies'})});
  assert.equal(response.status,404);
  response=await request(`/api/requirements/${req.req_id}/links/${linkId}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/requirements/${req.req_id}`);body=await response.json();assert.equal(body.requirement.links.length,0);
});

test('requirement-to-requirement links surface as incoming links on the target', async () => {
  let response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Source requirement'})});const source=(await response.json()).requirement;
  response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Target requirement'})});const target=(await response.json()).requirement;
  response=await request(`/api/requirements/${source.req_id}/links`,{method:'POST',body:JSON.stringify({targetType:'Requirement',targetReqId:target.req_id,relation:'DerivedFrom'})});
  assert.equal(response.status,201);
  response=await request(`/api/requirements/${target.req_id}`);const body=await response.json();
  assert.equal(body.requirement.incomingLinks.length,1);assert.equal(body.requirement.incomingLinks[0].from_req_id,source.req_id);
});

test('verification records track status and roll up into coverage', async () => {
  let response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Verifiable requirement'})});const req=(await response.json()).requirement;
  response=await request(`/api/requirements/${req.req_id}/verifications`,{method:'POST',body:JSON.stringify({method:'Test',status:'Not Verified'})});
  assert.equal(response.status,201);const verificationId=(await response.json()).verifications[0].id;
  response=await request(`/api/requirements/coverage`);let body=await response.json();
  assert.ok(body.unverified.some(r=>r.req_id===req.req_id));
  response=await request(`/api/requirements/verifications/${verificationId}`,{method:'PATCH',body:JSON.stringify({status:'Passed',notes:'Confirmed by test TC-01'})});
  assert.equal(response.status,200);const updated=(await response.json()).verifications[0];assert.equal(updated.status,'Passed');assert.ok(updated.verified_at);
  response=await request(`/api/requirements/coverage`);body=await response.json();
  assert.ok(!body.unverified.some(r=>r.req_id===req.req_id));assert.ok(body.coverage.passed>=1);
});

test('baselines freeze requirement snapshots and compare against later edits', async () => {
  let response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Baseline candidate',priority:'Should'})});
  const req=(await response.json()).requirement;
  response=await request('/api/requirements/baselines',{method:'POST',body:JSON.stringify({name:'Sprint freeze',requirementIds:[req.id]})});
  assert.equal(response.status,403);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/requirements/baselines',{method:'POST',body:JSON.stringify({name:'Sprint freeze',requirementIds:[req.id]})});
  assert.equal(response.status,201);const baseline=(await response.json()).baseline;assert.match(baseline.baseline_id,/^BL-\d{5}$/);assert.equal(baseline.items.length,1);
  response=await request(`/api/requirements/${req.req_id}`,{method:'PATCH',body:JSON.stringify({priority:'Must'})});assert.equal(response.status,200);
  response=await request(`/api/requirements/baselines/${baseline.baseline_id}`);const stored=(await response.json()).baseline;
  assert.equal(stored.items[0].priority,'Should');
  response=await request(`/api/requirements/baselines/${baseline.baseline_id}/compare`);const compare=(await response.json()).comparison;
  assert.ok(compare.modified.some(m=>m.req_id===req.req_id&&m.changedFields.includes('priority')));
});

test('enterprise admin manages users and groups, and deactivation actually revokes access', async () => {
  let response=await request('/api/admin/users',{method:'POST',body:JSON.stringify({username:'iam-test-user',password:'password',displayName:'IAM Test User',role:'Viewer'})});
  assert.equal(response.status,403);
  const adminToken=await loginAs('admin');
  response=await asToken(adminToken,'/api/admin/users',{method:'POST',body:JSON.stringify({username:'iam-test-user',password:'password',displayName:'IAM Test User',role:'Viewer'})});
  assert.equal(response.status,201);const newUser=(await response.json()).user;assert.equal(newUser.role,'Viewer');assert.equal(newUser.active,true);

  response=await asToken(adminToken,'/api/admin/groups',{method:'POST',body:JSON.stringify({name:'IAM Test Group'})});
  assert.equal(response.status,201);const group=(await response.json()).group;
  response=await asToken(adminToken,`/api/admin/groups/${group.id}/members`,{method:'POST',body:JSON.stringify({username:'iam-test-user'})});
  assert.equal(response.status,201);assert.ok((await response.json()).group.members.some(m=>m.username==='iam-test-user'));
  response=await asToken(adminToken,`/api/admin/groups/${group.id}/members`,{method:'POST',body:JSON.stringify({username:'iam-test-user'})});assert.equal(response.status,409);
  response=await asToken(adminToken,`/api/admin/groups/${group.id}/members/${newUser.id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await asToken(adminToken,`/api/admin/groups/${group.id}/members`,{method:'POST',body:JSON.stringify({username:'iam-test-user'})});assert.equal(response.status,201);

  response=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'iam-test-user',password:'password'})});
  assert.equal(response.status,200);const newUserToken=(await response.json()).token;
  response=await asToken(newUserToken,'/api/auth/me');assert.equal(response.status,200);

  response=await asToken(adminToken,`/api/admin/users/${newUser.id}`,{method:'PATCH',body:JSON.stringify({active:false})});
  assert.equal(response.status,200);assert.equal((await response.json()).user.active,false);

  response=await asToken(newUserToken,'/api/auth/me');assert.equal(response.status,401);
  response=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'iam-test-user',password:'password'})});
  assert.equal(response.status,403);

  response=await asToken(adminToken,'/api/admin/users');const admin=(await response.json()).users.find(u=>u.username==='admin');
  response=await asToken(adminToken,`/api/admin/users/${admin.id}`,{method:'PATCH',body:JSON.stringify({role:'Designer'})});
  assert.equal(response.status,409);
});

test('project membership requires Manager and is queryable', async () => {
  let response=await request('/api/schedules/projects',{method:'POST',body:JSON.stringify({name:'IAM Membership Project'})});
  assert.equal(response.status,201);const project=(await response.json()).project;
  response=await request(`/api/admin/projects/${project.project_id}/members`,{method:'POST',body:JSON.stringify({username:'engineer'})});
  assert.equal(response.status,403);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,`/api/admin/projects/${project.project_id}/members`,{method:'POST',body:JSON.stringify({username:'engineer',role:'Contributor'})});
  assert.equal(response.status,201);assert.ok((await response.json()).members.some(m=>m.username==='engineer'&&m.project_role==='Contributor'));
  response=await asToken(managerToken,`/api/admin/projects/${project.project_id}/members`,{method:'POST',body:JSON.stringify({username:'engineer'})});assert.equal(response.status,409);
  response=await request(`/api/admin/projects/${project.project_id}/members`);assert.equal(response.status,200);
  const projectMembers=(await response.json()).members,engineerMember=projectMembers.find(m=>m.username==='engineer');assert.ok(engineerMember);
  response=await asToken(managerToken,`/api/admin/projects/${project.project_id}/members/${engineerMember.id}`,{method:'DELETE'});assert.equal(response.status,204);
});

test('administration metadata exposes fixed roles, selectable ACL objects and explicit decisions',async()=>{
  let response=await request('/api/admin/roles');assert.equal(response.status,403);const managerToken=await loginAs('manager');response=await asToken(managerToken,'/api/admin/roles');assert.equal(response.status,200);let body=await response.json();assert.ok(body.roles.some(r=>r.name==='Administrator'&&r.fixed));assert.deepEqual(body.permissions,['Read','Create','Modify','Delete','Administer']);
  response=await asToken(managerToken,'/api/admin/acl/objects');assert.equal(response.status,200);body=await response.json();assert.ok(body.objects.some(o=>o.objectType==='Dataset'));assert.ok(body.objects.some(o=>o.objectType==='Requirement'));
  response=await asToken(managerToken,'/api/admin/acl/effective?objectType=Dataset&objectId=1');assert.equal(response.status,200);body=await response.json();assert.ok(Object.hasOwn(body.access,'Read'));assert.match(body.semantics,/explicit ACL decision/);
  response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Dataset',objectId:1,principalType:'User',principalId:'999999',permission:'Read'})});assert.equal(response.status,404);
});

test('ACL entries enforce server-side denial that overrides the normal role gate', async () => {
  let response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'ACL guarded requirement'})});
  const req=(await response.json()).requirement;
  response=await request(`/api/requirements/${req.req_id}`,{method:'PATCH',body:JSON.stringify({title:'Editable before any ACL exists'})});
  assert.equal(response.status,200);

  response=await request('/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Requirement',objectId:req.id,principalType:'User',principalId:req.owner_id,permission:'Modify'})});
  assert.equal(response.status,403);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Requirement',objectId:req.id,principalType:'Role',principalId:'Engineer',permission:'Modify'})});
  assert.equal(response.status,201);const entry=(await response.json()).entry;

  response=await request(`/api/requirements/${req.req_id}`,{method:'PATCH',body:JSON.stringify({title:'Should be blocked now'})});
  assert.equal(response.status,403);

  const engineerToken=await loginAs('engineer');
  response=await asToken(engineerToken,`/api/requirements/${req.req_id}`,{method:'PATCH',body:JSON.stringify({title:'Engineer can edit via ACL grant'})});
  assert.equal(response.status,200);assert.equal((await response.json()).requirement.title,'Engineer can edit via ACL grant');

  response=await request(`/api/admin/acl?objectType=Requirement&objectId=${req.id}`);assert.equal(response.status,200);
  assert.equal((await response.json()).entries.length,1);

  response=await asToken(managerToken,`/api/admin/acl/${entry.id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/requirements/${req.req_id}`,{method:'PATCH',body:JSON.stringify({title:'Editable again after revoke'})});
  assert.equal(response.status,200);
});

test('quality records persist, link to affected objects, and gate closure on open actions and an unresolved linked change', async () => {
  let response=await request('/api/quality/QR-00001');assert.equal(response.status,200);let body=await response.json();
  assert.equal(body.record.status,'Corrective Action');
  assert.ok(body.record.links.some(l=>l.target_type==='Requirement'&&l.target.label==='REQ-1028'));
  assert.ok(body.record.links.some(l=>l.target_type==='Item'&&l.target.label==='000746'));
  const changeLink=body.record.links.find(l=>l.target_type==='Change');assert.equal(changeLink.target.label,'CR-00428');assert.equal(changeLink.relation,'ResolvedBy');
  assert.equal(body.record.actions.length,2);const openAction=body.record.actions.find(a=>a.status==='Open');assert.equal(openAction.action_type,'Corrective');

  response=await request('/api/quality/QR-00001',{method:'PATCH',body:JSON.stringify({title:'Updated title persists'})});
  assert.equal(response.status,200);assert.equal((await response.json()).record.title,'Updated title persists');

  response=await request('/api/quality/QR-00001/status',{method:'POST',body:JSON.stringify({status:'Verification'})});assert.equal(response.status,200);
  response=await request('/api/quality/QR-00001/status',{method:'POST',body:JSON.stringify({status:'Closed'})});
  assert.equal(response.status,409);let pending=(await response.json()).pending;assert.equal(pending.length,1);assert.equal(pending[0].actionType,'Corrective');

  response=await request(`/api/quality/actions/${openAction.id}`,{method:'PATCH',body:JSON.stringify({status:'Done'})});assert.equal(response.status,200);
  response=await request('/api/quality/QR-00001/status',{method:'POST',body:JSON.stringify({status:'Closed'})});
  assert.equal(response.status,409);assert.match((await response.json()).error,/linked corrective change/);

  response=await request('/api/changes/CR-00428/submit',{method:'POST',body:'{}'});assert.equal(response.status,200);
  const engineerToken=await loginAs('engineer');
  response=await asToken(engineerToken,'/api/changes/reviews/inbox');let review=(await response.json()).reviews.find(r=>r.public_id==='CR-00428');
  response=await asToken(engineerToken,`/api/changes/reviews/${review.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});assert.equal(response.status,200);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/changes/reviews/inbox');review=(await response.json()).reviews.find(r=>r.public_id==='CR-00428');
  response=await asToken(managerToken,`/api/changes/reviews/${review.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});assert.equal(response.status,200);

  response=await request('/api/quality/QR-00001/status',{method:'POST',body:JSON.stringify({status:'Closed'})});
  assert.equal(response.status,200);body=await response.json();assert.equal(body.record.status,'Closed');assert.ok(body.record.closed_at);
});

test('quality ACL entries produce a real server-side denial that overrides the role gate', async () => {
  let response=await request('/api/quality',{method:'POST',body:JSON.stringify({title:'ACL guarded quality issue'})});
  assert.equal(response.status,201);const q=(await response.json()).record;
  response=await request(`/api/quality/${q.quality_id}`,{method:'PATCH',body:JSON.stringify({title:'Editable before ACL'})});assert.equal(response.status,200);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Quality',objectId:q.id,principalType:'Role',principalId:'Manager',permission:'Modify'})});
  assert.equal(response.status,201);
  response=await request(`/api/quality/${q.quality_id}`,{method:'PATCH',body:JSON.stringify({title:'Should be blocked'})});
  assert.equal(response.status,403);
  response=await asToken(managerToken,`/api/quality/${q.quality_id}`,{method:'PATCH',body:JSON.stringify({title:'Manager can edit via ACL'})});
  assert.equal(response.status,200);
});

test('FMEA entries validate S/O/D ranges, calculate RPN server-side, and support revised risk', async () => {
  let response=await request('/api/fmea',{method:'POST',body:JSON.stringify({title:'Test Assembly FMEA'})});
  assert.equal(response.status,201);const fmeaId=(await response.json()).analysis.fmea_id;

  response=await request(`/api/fmea/${fmeaId}/entries`,{method:'POST',body:JSON.stringify({itemFunction:'Seal',failureMode:'Leak',severity:0,occurrence:5,detection:5})});
  assert.equal(response.status,400);
  response=await request(`/api/fmea/${fmeaId}/entries`,{method:'POST',body:JSON.stringify({itemFunction:'Seal',failureMode:'Leak',severity:5,occurrence:800,detection:5})});
  assert.equal(response.status,400);
  response=await request(`/api/fmea/${fmeaId}/entries`,{method:'POST',body:JSON.stringify({itemFunction:'Seal',failureMode:'Leak',severity:5,occurrence:5,detection:-4})});
  assert.equal(response.status,400);

  response=await request(`/api/fmea/${fmeaId}/entries`,{method:'POST',body:JSON.stringify({itemFunction:'Seal',failureMode:'Leak',severity:8,occurrence:6,detection:5,rpn:99999})});
  assert.equal(response.status,201);let entries=(await response.json()).entries;const entry=entries.find(e=>e.failure_mode==='Leak');
  assert.equal(entry.rpn,8*6*5);assert.equal(entry.revised_rpn,null);

  response=await request(`/api/fmea/entries/${entry.id}/actions`,{method:'POST',body:JSON.stringify({action:'Redesign seal geometry'})});
  assert.equal(response.status,201);const action=(await response.json()).actions[0];

  response=await request(`/api/fmea/entries/${entry.id}`,{method:'PATCH',body:JSON.stringify({revisedSeverity:8,revisedOccurrence:2,revisedDetection:3})});
  assert.equal(response.status,200);const revised=(await response.json()).entries.find(e=>e.id===entry.id);
  assert.equal(revised.revised_rpn,8*2*3);assert.ok(revised.revised_rpn<revised.rpn);

  response=await request(`/api/fmea/actions/${action.id}`,{method:'PATCH',body:JSON.stringify({status:'Done'})});
  assert.equal(response.status,200);assert.equal((await response.json()).actions[0].status,'Done');
});

test('FMEA entries link to PLM objects and high-risk filtering reflects mitigated risk', async () => {
  let response=await request('/api/fmea/FMEA-00001');assert.equal(response.status,200);let body=await response.json();
  assert.ok(body.analysis.links.some(l=>l.target_type==='Item'&&l.target.label==='000746'));
  const gasket=body.analysis.entries.find(e=>e.failure_mode.startsWith('Gasket'));
  assert.equal(gasket.rpn,9*6*7);assert.equal(gasket.revised_rpn,9*2*5);

  response=await request('/api/fmea/entries/high-risk?threshold=' + (gasket.rpn - 1));
  assert.equal(response.status,200);let highRisk=(await response.json()).entries;
  assert.ok(!highRisk.some(e=>e.id===gasket.id),'mitigated entry should use revised RPN, not original, for risk filtering');

  response=await request('/api/fmea/entries/high-risk?threshold=' + gasket.revised_rpn);
  highRisk=(await response.json()).entries;assert.ok(highRisk.some(e=>e.id===gasket.id));
});

test('compliance records map requirements, attach evidence, and calculate coverage without duplicate inflation', async () => {
  let response=await request('/api/compliance/COMP-00001');assert.equal(response.status,200);let body=await response.json();
  assert.equal(body.record.coverage.total,2);assert.equal(body.record.coverage.verified,1);assert.equal(body.record.coverage.failed,1);assert.equal(body.record.coverage.unverified,0);
  assert.equal(body.record.coverage.missingEvidence,2,'seeded obligations have no evidence_dataset_id or requirement_link yet');

  response=await request('/api/compliance',{method:'POST',body:JSON.stringify({title:'Test Compliance Standard',authority:'Internal'})});
  assert.equal(response.status,201);const comp=(await response.json()).record;assert.equal(comp.coverage.total,0);

  response=await request('/api/requirements',{method:'POST',body:JSON.stringify({title:'Compliance-mapped requirement'})});
  const req=(await response.json()).requirement;
  response=await request(`/api/compliance/${comp.compliance_id}/requirements`,{method:'POST',body:JSON.stringify({targetReqId:req.req_id})});
  assert.equal(response.status,201);assert.equal((await response.json()).coverage.total,1);

  response=await request(`/api/compliance/${comp.compliance_id}/requirements`,{method:'POST',body:JSON.stringify({targetReqId:req.req_id})});
  assert.equal(response.status,409,'duplicate mapping must be rejected, not silently double-counted');

  response=await request(`/api/compliance/${comp.compliance_id}/coverage`);body=await response.json();
  assert.equal(body.coverage.total,1);assert.equal(body.coverage.unverified,1,'unmapped-evidence requirement with no verification is a gap');

  response=await request(`/api/requirements/${req.req_id}/verifications`,{method:'POST',body:JSON.stringify({method:'Test',status:'Failed',notes:'Sample failed'})});
  assert.equal(response.status,201);
  response=await request(`/api/compliance/${comp.compliance_id}/coverage`);body=await response.json();
  assert.equal(body.coverage.failed,1);assert.equal(body.coverage.unverified,0);

  response=await request(`/api/compliance/${comp.compliance_id}/evidence`,{method:'POST',body:JSON.stringify({targetType:'Item',itemId:'000746',revision:'A'})});
  assert.equal(response.status,201);assert.equal((await response.json()).evidence.length,1);
});

test('MBOM lines seed from EBOM, support manufacturing-only additions, and stay immutable once Released', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'MBOM-100',name:'MBOM Parent Assembly',kind:'Assembly'})});assert.equal(response.status,201);
  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'MBOM-101',name:'MBOM Design Part',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'MBOM-102',name:'MBOM Consumable',kind:'Part'})});assert.equal(response.status,201);
  response=await request('/api/items/MBOM-100/revisions/A/bom',{method:'POST',body:JSON.stringify({childItemId:'MBOM-101',childRevision:'A',quantity:2,findNumber:'10'})});
  assert.equal(response.status,201);

  response=await request('/api/items/MBOM-100/revisions/A/mbom');assert.equal(response.status,200);assert.equal((await response.json()).lines.length,0);
  response=await request('/api/items/MBOM-100/revisions/A/mbom/seed-from-ebom',{method:'POST',body:'{}'});
  assert.equal(response.status,201);let seeded=await response.json();assert.equal(seeded.created,1);assert.equal(seeded.lines[0].item_id,'MBOM-101');assert.equal(seeded.lines[0].quantity,2);
  response=await request('/api/items/MBOM-100/revisions/A/mbom/seed-from-ebom',{method:'POST',body:'{}'});
  assert.equal(response.status,200,'a second seed must not duplicate lines already sourced from the same EBOM row');assert.equal((await response.json()).created,0);

  response=await request('/api/items/MBOM-100/revisions/A/mbom/compare');let compare=(await response.json()).comparison;
  assert.equal(compare.ebomOnly.length,0);assert.equal(compare.matched.length,1);assert.equal(compare.mbomOnly.length,0);

  response=await request('/api/items/MBOM-100/revisions/A/mbom',{method:'POST',body:JSON.stringify({childItemId:'MBOM-102',childRevision:'A',quantity:1,findNumber:'90',notes:'Manufacturing-only consumable'})});
  assert.equal(response.status,201);const consumableLine=(await response.json()).line;assert.equal(consumableLine.source_bom_line_id,null);

  response=await request('/api/items/MBOM-100/revisions/A/mbom/compare');compare=(await response.json()).comparison;
  assert.equal(compare.mbomOnly.length,1);assert.equal(compare.mbomOnly[0].item_id,'MBOM-102');assert.equal(compare.matched.length,1);

  response=await request(`/api/items/MBOM-100/revisions/A/mbom/${consumableLine.id}`,{method:'PATCH',body:JSON.stringify({quantity:3})});
  assert.equal(response.status,200);assert.equal((await response.json()).line.quantity,3);
  response=await request(`/api/items/MBOM-100/revisions/A/mbom/${consumableLine.id}`,{method:'PATCH',body:JSON.stringify({quantity:0})});
  assert.equal(response.status,400);
  response=await request(`/api/items/MBOM-100/revisions/A/mbom/${consumableLine.id}`,{method:'DELETE'});assert.equal(response.status,204);

  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/items/MBOM-100/revisions/A/status',{method:'PATCH',body:JSON.stringify({status:'In Review'})});assert.equal(response.status,200);
  response=await asToken(managerToken,'/api/items/MBOM-100/revisions/A/status',{method:'PATCH',body:JSON.stringify({status:'Released'})});assert.equal(response.status,200);
  response=await request('/api/items/MBOM-100/revisions/A/mbom',{method:'POST',body:JSON.stringify({childItemId:'MBOM-101',childRevision:'A',quantity:1})});
  assert.equal(response.status,409);
  response=await request('/api/items/MBOM-100/revisions/A/mbom/seed-from-ebom',{method:'POST',body:'{}'});assert.equal(response.status,409);
});

test('process plans sequence operations with work centers, reject conflicts, and enforce ACL and release immutability', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'MBOM-200',name:'Process Plan Test Assembly',kind:'Assembly'})});assert.equal(response.status,201);
  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'MBOM-201',name:'Process Plan Test Part',kind:'Part'})});assert.equal(response.status,201);

  response=await request('/api/work-centers',{method:'POST',body:JSON.stringify({code:'WC-PPT-01',name:'Plan Test Station'})});
  assert.equal(response.status,403,'work centers are shared manufacturing master data and require Manager');
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/work-centers',{method:'POST',body:JSON.stringify({code:'WC-PPT-01',name:'Plan Test Station',department:'Assembly'})});
  assert.equal(response.status,201);const workCenter=(await response.json()).workCenter;
  response=await asToken(managerToken,'/api/work-centers',{method:'POST',body:JSON.stringify({code:'WC-PPT-01',name:'Duplicate code'})});
  assert.equal(response.status,409);

  response=await request('/api/process-plans',{method:'POST',body:JSON.stringify({itemId:'MBOM-200',revision:'A',name:'Plan test build sequence'})});
  assert.equal(response.status,201);const plan=(await response.json()).plan;assert.match(plan.process_id,/^PP-\d{5}$/);assert.equal(plan.status,'Draft');

  response=await request(`/api/process-plans/${plan.process_id}/operations`,{method:'POST',body:JSON.stringify({sequence:10,name:'Assemble',workCenterId:workCenter.id,standardTimeMinutes:12})});
  assert.equal(response.status,201);const op10=(await response.json()).operation;
  response=await request(`/api/process-plans/${plan.process_id}/operations`,{method:'POST',body:JSON.stringify({sequence:10,name:'Duplicate sequence'})});
  assert.equal(response.status,409);
  response=await request(`/api/process-plans/${plan.process_id}/operations`,{method:'POST',body:JSON.stringify({sequence:20,name:'Inspect'})});
  assert.equal(response.status,201);

  response=await request(`/api/process-operations/${op10.id}`,{method:'PATCH',body:JSON.stringify({name:'Assemble sub-frame',standardTimeMinutes:15})});
  assert.equal(response.status,200);assert.equal((await response.json()).operation.name,'Assemble sub-frame');

  response=await request('/api/items/MBOM-200/revisions/A/mbom',{method:'POST',body:JSON.stringify({childItemId:'MBOM-201',childRevision:'A',quantity:1,findNumber:'10',operationId:op10.id})});
  assert.equal(response.status,201);assert.equal((await response.json()).line.operation_name,'Assemble sub-frame');
  response=await request('/api/items/MBOM-200/revisions/A/mbom',{method:'POST',body:JSON.stringify({childItemId:'MBOM-201',childRevision:'A',quantity:1,operationId:999999})});
  assert.equal(response.status,400,'operationId must belong to a process plan for this revision');

  response=await request(`/api/process-plans/${plan.process_id}`,{method:'PATCH',body:JSON.stringify({name:'Should be blocked before ACL grant'})});
  assert.equal(response.status,200,'no ACL entries exist yet, so the normal Designer role gate applies');
  response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'ProcessPlan',objectId:plan.id,principalType:'Role',principalId:'Manager',permission:'Modify'})});
  assert.equal(response.status,201);
  response=await request(`/api/process-plans/${plan.process_id}`,{method:'PATCH',body:JSON.stringify({name:'Should now be blocked'})});
  assert.equal(response.status,403);
  response=await asToken(managerToken,`/api/process-plans/${plan.process_id}`,{method:'PATCH',body:JSON.stringify({name:'Manager can edit via ACL',status:'Released'})});
  assert.equal(response.status,200);assert.equal((await response.json()).plan.status,'Released');

  response=await asToken(managerToken,`/api/process-plans/${plan.process_id}/operations`,{method:'POST',body:JSON.stringify({sequence:30,name:'Too late'})});
  assert.equal(response.status,409);
  response=await asToken(managerToken,`/api/process-operations/${op10.id}`,{method:'DELETE'});
  assert.equal(response.status,409);
});

test('quality issue links to a change and requirement to verification to quality traceability is queryable', async () => {
  let response=await request('/api/requirements/REQ-1028');assert.equal(response.status,200);let body=await response.json();
  assert.ok(body.requirement.verifications.some(v=>v.status==='Failed'));

  response=await request('/api/quality?q=Enclosure');assert.equal(response.status,200);body=await response.json();
  const qr=body.records.find(r=>r.quality_id==='QR-00001');assert.ok(qr);

  response=await request(`/api/quality/${qr.quality_id}`);body=await response.json();
  const requirementLink=body.record.links.find(l=>l.target_type==='Requirement');assert.equal(requirementLink.target.label,'REQ-1028');
  const changeLink=body.record.links.find(l=>l.target_type==='Change');assert.equal(changeLink.target.label,'CR-00428');

  response=await request('/api/changes/CR-00428');assert.equal(response.status,200);body=await response.json();
  assert.ok(['Approved','Implementing','Closed'].includes(body.change.status),'change should have progressed via the earlier lifecycle test');
});

test('suppliers persist, validate status, and support approval gating', async () => {
  let response=await request('/api/suppliers');assert.equal(response.status,200);let body=await response.json();
  assert.ok(body.suppliers.some(s=>s.supplier_id==='SUP-00001'&&s.status==='Approved'));
  response=await request('/api/suppliers',{method:'POST',body:JSON.stringify({name:'Test Fasteners Co',status:'Bogus'})});assert.equal(response.status,400);
  response=await request('/api/suppliers',{method:'POST',body:JSON.stringify({name:'Test Fasteners Co'})});
  assert.equal(response.status,201);const supplier=(await response.json()).supplier;assert.match(supplier.supplier_id,/^SUP-\d{5}$/);assert.equal(supplier.status,'Prospective');
  response=await request('/api/suppliers',{method:'POST',body:JSON.stringify({name:'Should be blocked',status:'Approved'})});
  assert.equal(response.status,403,'a Designer cannot create a supplier already marked Approved');
  response=await request(`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({description:'Updated by Designer'})});
  assert.equal(response.status,200);assert.equal((await response.json()).supplier.description,'Updated by Designer');
  response=await request(`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({status:'Approved'})});
  assert.equal(response.status,403,'a Designer cannot approve an existing supplier');
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({status:'Approved'})});
  assert.equal(response.status,200);assert.equal((await response.json()).supplier.status,'Approved');
});

test('supplier-part relationships support multiple suppliers per part and reject duplicates', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-100',name:'Costing Test Bracket',kind:'Part'})});
  assert.equal(response.status,201);
  response=await request('/api/suppliers/SUP-00001/parts',{method:'POST',body:JSON.stringify({itemId:'COST-100',revision:'A',supplierPartNumber:'ST-100',leadTimeDays:-1})});
  assert.equal(response.status,400,'negative lead time is rejected');
  response=await request('/api/suppliers/SUP-00001/parts',{method:'POST',body:JSON.stringify({itemId:'COST-100',revision:'A',supplierPartNumber:'ST-100',minOrderQuantity:0})});
  assert.equal(response.status,400,'zero minimum order quantity is rejected');
  response=await request('/api/suppliers/SUP-00001/parts',{method:'POST',body:JSON.stringify({itemId:'COST-100',revision:'A',supplierPartNumber:'ST-100',approved:true,leadTimeDays:10})});
  assert.equal(response.status,201);const partA=(await response.json()).part;
  response=await request('/api/suppliers/SUP-00001/parts',{method:'POST',body:JSON.stringify({itemId:'COST-100',revision:'A',supplierPartNumber:'ST-100'})});
  assert.equal(response.status,409,'an identical supplier-part relationship is rejected');
  response=await request('/api/suppliers/SUP-00002/parts',{method:'POST',body:JSON.stringify({itemId:'COST-100',revision:'A',supplierPartNumber:'GS-100',approved:true,leadTimeDays:20})});
  assert.equal(response.status,201,'a second, different supplier can source the same part');
  response=await request('/api/suppliers/SUP-00001/parts');let body=await response.json();assert.ok(body.parts.some(p=>p.id===partA.id));
  response=await request(`/api/supplier-parts/${partA.id}`,{method:'PATCH',body:JSON.stringify({leadTimeDays:15})});
  assert.equal(response.status,200);assert.equal((await response.json()).part.lead_time_days,15);
});

test('quotes validate currency and price, preserve pricing history, and select the correct quantity break at boundaries', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-200',name:'Costing Test Fastener',kind:'Part'})});
  assert.equal(response.status,201);
  response=await request('/api/suppliers/SUP-00003/parts',{method:'POST',body:JSON.stringify({itemId:'COST-200',revision:'A',supplierPartNumber:'AA-200',approved:true})});
  const part=(await response.json()).part;
  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'XYZ',breaks:[{minQuantity:1,unitCost:10}]})});
  assert.equal(response.status,400,'invalid currency code is rejected');
  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'USD',breaks:[{minQuantity:1,unitCost:-5}]})});
  assert.equal(response.status,400,'negative unit cost is rejected');
  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'USD',status:'Accepted',breaks:[]})});
  assert.equal(response.status,400,'at least one quantity break is required');
  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'USD',status:'Accepted',
    breaks:[{minQuantity:1,unitCost:25},{minQuantity:10,unitCost:21.5},{minQuantity:100,unitCost:18.75}]})});
  assert.equal(response.status,201);const quote1=(await response.json()).quote;assert.match(quote1.quote_id,/^Q-\d{5}$/);
  const priceAt=async(qty)=>{const r=await request(`/api/items/COST-200/revisions/A/sourcing-options?quantity=${qty}`);const opts=(await r.json()).options;return opts.find(o=>o.quoteId===quote1.id).unitCost};
  assert.equal(await priceAt(1),25);assert.equal(await priceAt(9),25);assert.equal(await priceAt(10),21.5);assert.equal(await priceAt(99),21.5);assert.equal(await priceAt(100),18.75);assert.equal(await priceAt(1000),18.75);
  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'USD',status:'Accepted',breaks:[{minQuantity:1,unitCost:22}]})});
  assert.equal(response.status,201);
  response=await request(`/api/supplier-parts/${part.id}/quotes`);let body=await response.json();
  assert.equal(body.quotes.length,2,'a new quote does not overwrite the prior one');
  const original=body.quotes.find(q=>q.id===quote1.id);assert.equal(original.breaks.find(b=>b.min_quantity===1).unit_cost,25,'the original quote pricing is preserved unchanged');
});

test('EBOM roll-up multiplies quantities through nested structure and uses Make/Buy leaf cost', async () => {
  let response=await request('/api/items/000971/revisions/A/cost?method=EBOM&quantity=1');
  assert.equal(response.status,200);let cost=(await response.json()).cost;
  assert.equal(cost.total,45);assert.equal(cost.currency,'USD');assert.equal(cost.completeness,'Complete');assert.equal(cost.tree.type,'Manufactured');
  response=await request('/api/items/000970/revisions/A/cost?method=EBOM&quantity=2');
  assert.equal(response.status,200);cost=(await response.json()).cost;
  assert.equal(cost.total,90,'assembly quantity 2 x BOM line quantity 1 x $45 unit cost = $90');
  assert.equal(cost.tree.children[0].quantity,2);assert.equal(cost.tree.children[0].extendedCost,90);
  response=await request('/api/items/000970/revisions/A/cost?method=EBOM&quantity=0');assert.equal(response.status,400);
});

test('MBOM roll-up includes manufacturing-only content and process-operation cost, and missing sourcing is reported not zeroed', async () => {
  let response=await request('/api/items/000746/revisions/A/cost?method=MBOM&quantity=1');
  assert.equal(response.status,200);let cost=(await response.json()).cost;
  assert.equal(cost.completeness,'Complete');assert.ok(cost.total>0);assert.equal(cost.currency,'USD');
  const gasketLine=cost.tree.children.find(c=>c.item_id==='CONS-00001');assert.ok(gasketLine);assert.equal(gasketLine.type,'Manufacturing-only');assert.ok(gasketLine.extendedCost>0);
  const opsLine=cost.tree.children.find(c=>c.type==='Operations');assert.ok(opsLine);assert.ok(opsLine.extendedCost>0,'process-plan operation cost is included in the MBOM roll-up');
  const completeTotal=cost.total;

  response=await request('/api/items/000746/revisions/A/cost/compare?quantity=1');assert.equal(response.status,200);
  let comparison=(await response.json()).comparison;
  assert.equal(comparison.ebom.completeness,'Incomplete','the gearmotor assembly itself has no EBOM structure or leaf cost data');
  assert.equal(comparison.ebom.total,null,'unknown cost must not be reported as zero');
  assert.equal(comparison.comparable,false);assert.ok(comparison.note);
  assert.ok(comparison.mbom.manufacturingOnlyCost>0);assert.ok(comparison.mbom.processCost>0);

  response=await request('/api/items/CONS-00001/revisions/A/sourcing-selection');const selection=(await response.json()).selection;
  const gasketCostBefore=gasketLine.extendedCost;
  response=await request('/api/items/CONS-00001/revisions/A/sourcing-selection',{method:'DELETE'});assert.equal(response.status,204);
  response=await request('/api/items/000746/revisions/A/cost?method=MBOM&quantity=1');cost=(await response.json()).cost;
  assert.equal(cost.completeness,'Incomplete','with no selection and two approved valid quotes, sourcing is ambiguous');
  assert.equal(cost.total,Math.round((completeTotal-gasketCostBefore)*100)/100,'the reported total is the sum of what is still known (operations), not zero and not null when something remains known');
  assert.ok(cost.missingLines.some(l=>l.path.includes('CONS-00001')));

  response=await request('/api/items/CONS-00001/revisions/A/sourcing-selection',{method:'POST',body:JSON.stringify({quoteId:selection.quote_id})});
  assert.equal(response.status,201);
  response=await request('/api/items/000746/revisions/A/cost?method=MBOM&quantity=1');cost=(await response.json()).cost;
  assert.equal(cost.completeness,'Complete');assert.equal(cost.total,completeTotal,'restoring the sourcing selection returns the original complete cost');
});

test('sourcing selection can require an approved supplier and reports a stale selection without silently switching', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-300',name:'Costing Sourcing Test',kind:'Part'})});
  assert.equal(response.status,201);
  response=await request('/api/suppliers/SUP-00003/parts',{method:'POST',body:JSON.stringify({itemId:'COST-300',revision:'A',supplierPartNumber:'AA-300',approved:false})});
  const part=(await response.json()).part;
  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'USD',status:'Accepted',breaks:[{minQuantity:1,unitCost:12}]})});
  const quote=(await response.json()).quote;
  response=await request('/api/items/COST-300/revisions/A/sourcing-selection',{method:'POST',body:JSON.stringify({quoteId:quote.id,requireApproved:true})});
  assert.equal(response.status,409,'the supplier is not Approved and requireApproved was set');
  response=await request('/api/items/COST-300/revisions/A/sourcing-selection',{method:'POST',body:JSON.stringify({quoteId:quote.id})});
  assert.equal(response.status,201);

  response=await request(`/api/supplier-parts/${part.id}/quotes`,{method:'POST',body:JSON.stringify({currency:'USD',status:'Accepted',validFrom:'2020-01-01',validTo:'2020-06-30',breaks:[{minQuantity:1,unitCost:9}]})});
  const staleQuote=(await response.json()).quote;
  response=await request('/api/items/COST-300/revisions/A/sourcing-selection',{method:'POST',body:JSON.stringify({quoteId:staleQuote.id})});
  assert.equal(response.status,201);
  response=await request('/api/items/COST-300/revisions/A/sourcing-selection');assert.equal((await response.json()).selection.stale,true);
  response=await request('/api/items/COST-300/revisions/A/cost?method=EBOM&quantity=1');const cost=(await response.json()).cost;
  assert.equal(cost.completeness,'Incomplete');assert.ok(cost.warnings.some(w=>w.includes('stale')),'an expired selected quote must not be silently reused for cost');
});

test('missing work-center rate and mixed-currency lines are reported explicitly, not treated as zero', async () => {
  let response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-400',name:'Costing Rate Test Assembly',kind:'Assembly'})});
  assert.equal(response.status,201);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/work-centers',{method:'POST',body:JSON.stringify({code:'WC-COST-01',name:'Unrated Station'})});
  assert.equal(response.status,201);const unratedWc=(await response.json()).workCenter;assert.equal(unratedWc.labor_rate_per_hour,0);
  response=await request('/api/process-plans',{method:'POST',body:JSON.stringify({itemId:'COST-400',revision:'A',name:'Rate test plan'})});
  const plan=(await response.json()).plan;
  response=await request(`/api/process-plans/${plan.process_id}/operations`,{method:'POST',body:JSON.stringify({sequence:10,name:'Unrated op',workCenterId:unratedWc.id,setupMinutes:10,runMinutesPerUnit:2})});
  assert.equal(response.status,201);
  response=await request(`/api/process-plans/${plan.process_id}/operations`,{method:'POST',body:JSON.stringify({sequence:20,name:'No time op'})});
  assert.equal(response.status,201);
  response=await request('/api/items/COST-400/revisions/A/cost?method=MBOM&quantity=1');const cost=(await response.json()).cost;
  assert.equal(cost.completeness,'Incomplete');assert.ok(cost.warnings.some(w=>w.includes('no configured cost rate')));

  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-410',name:'USD Leaf',kind:'Part'})});
  response=await request('/api/items/COST-410/revisions/A/cost-records',{method:'POST',body:JSON.stringify({category:'Manufactured Material',amount:10,currency:'USD'})});
  assert.equal(response.status,201);
  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-420',name:'EUR Leaf',kind:'Part'})});
  response=await request('/api/items/COST-420/revisions/A/cost-records',{method:'POST',body:JSON.stringify({category:'Manufactured Material',amount:8,currency:'EUR'})});
  await request('/api/items/COST-410/revisions/A/cost-records',{method:'POST',body:JSON.stringify({category:'Other',amount:-1,currency:'USD'})}).then(r=>assert.equal(r.status,400,'negative cost amounts are rejected'));
  response=await request('/api/items',{method:'POST',body:JSON.stringify({itemId:'COST-430',name:'Mixed Currency Assembly',kind:'Assembly'})});
  await request('/api/items/COST-430/revisions/A/bom',{method:'POST',body:JSON.stringify({childItemId:'COST-410',childRevision:'A'})});
  await request('/api/items/COST-430/revisions/A/bom',{method:'POST',body:JSON.stringify({childItemId:'COST-420',childRevision:'A'})});
  response=await request('/api/items/COST-430/revisions/A/cost?method=EBOM&quantity=1');const mixed=(await response.json()).cost;
  assert.equal(mixed.total,null,'mixed currencies must not be silently summed');assert.equal(mixed.completeness,'Incomplete');
  assert.equal(mixed.mixedCurrency,true);
});

test('cost snapshots freeze historical calculations and support structured comparison', async () => {
  let response=await request('/api/items/000746/revisions/A/cost-snapshots',{method:'POST',body:JSON.stringify({method:'MBOM',quantity:1,total:999999})});
  assert.equal(response.status,201);const snap1=(await response.json()).snapshot;assert.match(snap1.snapshot_id,/^CS-\d{5}$/);
  assert.notEqual(snap1.total,999999,'a client-supplied fake total is ignored; the server always computes its own');
  assert.equal(typeof snap1.total,'number');assert.ok(Number.isFinite(snap1.total));

  const selResponse=await request('/api/items/CONS-00001/revisions/A/sourcing-selection');const originalSelection=(await selResponse.json()).selection;
  response=await request('/api/supplier-parts/1/quotes',{method:'POST',body:JSON.stringify({currency:'USD',status:'Accepted',validFrom:'2020-01-01',breaks:[{minQuantity:1,unitCost:originalSelection.quote.breaks?.[0]?.unit_cost+50||99}]})});
  const higherQuote=(await response.json()).quote;
  await request('/api/items/CONS-00001/revisions/A/sourcing-selection',{method:'POST',body:JSON.stringify({quoteId:higherQuote.id})});

  response=await request('/api/items/000746/revisions/A/cost-snapshots',{method:'POST',body:JSON.stringify({method:'MBOM',quantity:1})});
  const snap2=(await response.json()).snapshot;assert.notEqual(snap2.total,snap1.total,'the recalculated snapshot reflects the new sourcing');

  response=await request(`/api/cost-snapshots/${snap1.snapshot_id}`);assert.equal((await response.json()).snapshot.total,snap1.total,'the first snapshot is unaffected by the later quote change');

  response=await request(`/api/cost-snapshots/compare?a=${snap1.snapshot_id}&b=${snap2.snapshot_id}`);assert.equal(response.status,200);
  const comparison=(await response.json()).comparison;assert.equal(comparison.totalChanged,true);assert.equal(comparison.totalBefore,snap1.total);assert.equal(comparison.totalAfter,snap2.total);

  await request('/api/items/CONS-00001/revisions/A/sourcing-selection',{method:'POST',body:JSON.stringify({quoteId:originalSelection.quote_id})});
});

test('change cost impact reports a delta only once implemented, and Quality can link to a Supplier', async () => {
  let response=await request('/api/changes',{method:'POST',body:JSON.stringify({type:'Change Request',title:'Costing impact test'})});
  const changeId=(await response.json()).change.change_id;
  response=await request(`/api/changes/${changeId}/items`,{method:'POST',body:JSON.stringify({itemId:'000971',revision:'A',relationType:'Affected',disposition:'Revise'})});
  let items=(await response.json()).change.items;const relationId=items.find(i=>i.item_id==='000971').relation_id;
  response=await request(`/api/changes/${changeId}/cost-impact?method=EBOM&quantity=1`);let body=await response.json();
  assert.equal(body.impact[0].status,'not yet implemented — no cost delta available');

  response=await request(`/api/changes/${changeId}/submit`,{method:'POST',body:'{}'});assert.equal(response.status,200);
  const engineerToken=await loginAs('engineer');response=await asToken(engineerToken,'/api/changes/reviews/inbox');let review=(await response.json()).reviews.find(r=>r.public_id===changeId);
  await asToken(engineerToken,`/api/changes/reviews/${review.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});
  const managerToken=await loginAs('manager');response=await asToken(managerToken,'/api/changes/reviews/inbox');review=(await response.json()).reviews.find(r=>r.public_id===changeId);
  await asToken(managerToken,`/api/changes/reviews/${review.id}/decision`,{method:'POST',body:JSON.stringify({decision:'approve',comment:'ok'})});
  response=await request(`/api/changes/${changeId}/items/${relationId}/implement`,{method:'POST',body:'{}'});assert.equal(response.status,200);

  response=await request(`/api/changes/${changeId}/cost-impact?method=EBOM&quantity=1`);body=await response.json();
  const line=body.impact[0];assert.equal(line.beforeTotal,45);assert.equal(line.beforeComplete,true);
  assert.equal(line.afterTotal,null,'the new revision has no cost_record of its own yet, so its cost is unknown, not silently copied or zeroed');
  assert.equal(line.afterComplete,false);assert.equal(line.delta,null,'a delta cannot be computed while the after-cost is unknown');

  response=await request('/api/quality',{method:'POST',body:JSON.stringify({title:'Supplier-linked nonconformance'})});
  const quality=(await response.json()).record;
  response=await request(`/api/quality/${quality.quality_id}/links`,{method:'POST',body:JSON.stringify({targetType:'Supplier',supplierId:'SUP-00001',relation:'Affects'})});
  assert.equal(response.status,201);const links=(await response.json()).links;assert.ok(links.some(l=>l.target_type==='Supplier'&&l.target.label==='SUP-00001'));
});

test('ACL entries enforce a real server-side denial on Supplier Modify', async () => {
  let response=await request('/api/suppliers',{method:'POST',body:JSON.stringify({name:'ACL Guarded Supplier'})});
  const supplier=(await response.json()).supplier;
  response=await request(`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({description:'editable before any ACL exists'})});
  assert.equal(response.status,200);
  const managerToken=await loginAs('manager');
  response=await asToken(managerToken,'/api/admin/acl',{method:'POST',body:JSON.stringify({objectType:'Supplier',objectId:supplier.id,principalType:'Role',principalId:'Manager',permission:'Modify'})});
  assert.equal(response.status,201);const entry=(await response.json()).entry;
  response=await request(`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({description:'should be blocked now'})});
  assert.equal(response.status,403);
  response=await asToken(managerToken,`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({description:'manager can edit via ACL'})});
  assert.equal(response.status,200);
  response=await asToken(managerToken,`/api/admin/acl/${entry.id}`,{method:'DELETE'});assert.equal(response.status,204);
  response=await request(`/api/suppliers/${supplier.supplier_id}`,{method:'PATCH',body:JSON.stringify({description:'editable again after revoke'})});
  assert.equal(response.status,200);
});
