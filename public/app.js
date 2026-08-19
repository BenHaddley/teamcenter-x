(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const TOKEN = 'tcx_session_token';
  const login = $('#login-view'); const app = $('#home-view');
  let homeData = null; let toastTimer;

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    const token = localStorage.getItem(TOKEN); if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, { ...options, headers }); const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Request failed'); return body;
  }
  function notify(message) { const el = $('#toast'); el.textContent = message; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2600); }
  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function showApp() { login.classList.add('hidden'); app.classList.remove('hidden'); }
  function showLogin() { app.classList.add('hidden'); login.classList.remove('hidden'); }
  const titles = { home:['Home','Teamcenter X'], product:['Gearmotor Main Assembly','Product structure'], changes:['Change Management','Impact analysis'], requirements:['Requirements','Systems Engineering'], schedule:['Schedule','Program Planning'] };
  function navigate(view) {
    $$('.view').forEach(v => v.classList.toggle('active', v.dataset.screen === view));
    $$('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $('#page-title').textContent = titles[view][0]; $('#page-subtitle').textContent = titles[view][1];
    window.location.hash = view; window.scrollTo(0,0);
  }
  function icon(kind) { return kind === 'Document' ? '▤' : kind === 'Task' ? '✓' : kind === 'Assembly' ? '◈' : '◆'; }
  function renderHome(data) {
    $('#user-name').textContent = data.user.display_name.split(' ')[0]; $('#task-count').textContent = data.tasks.length;
    $('#recent-body').innerHTML = data.recent.slice(0,6).map(i => `<button class="object-card" data-open-item="${esc(i.item_id || '000746')}"><div class="thumb">${icon(i.kind)}</div><div><b>${esc(i.name)}</b><small>${esc(i.item_id || 'Workflow task')} · ${esc(i.status)}</small></div></button>`).join('');
    $('#tasks-body').innerHTML = data.tasks.slice(0,4).map(t => `<button class="task-row" data-task="${t.id}"><span>✓</span><div><b>${esc(t.name)}</b><small>${esc(t.description || 'Assigned to you')}</small></div><em>${esc(t.status)}</em></button>`).join('');
    $('#favorites-body').innerHTML = data.favorites.slice(0,4).map(i => `<button class="compact-row" data-open-item="${i.item_id}"><span>${icon(i.kind)}</span><div><b>${esc(i.name)}</b><small>${i.item_id} / ${i.revision}</small></div></button>`).join('');
    $('#discussions-body').innerHTML = data.discussions.slice(0,3).map(d => `<button class="activity-row"><b>${esc(d.name)}</b><small>${esc(d.body)}</small></button>`).join('');
    bindDynamic();
  }
  const components = [
    {id:'000746',name:'Gearmotor Main Assembly',rev:'A',qty:'1',status:'Released',type:'Assembly',material:'Steel',level:0},
    {id:'000775',name:'Gear Output Drive Shaft',rev:'A',qty:'1',status:'Released',type:'Part',material:'Alloy steel',level:1},
    {id:'000748',name:'Gearbox Input Flange',rev:'A',qty:'1',status:'Released',type:'Part',material:'Steel',level:1},
    {id:'000778',name:'Electrical Conduit Cover',rev:'A',qty:'1',status:'In Work',type:'Part',material:'Aluminum',level:1},
    {id:'000760',name:'Gearbox Frame',rev:'A',qty:'1',status:'In Work',type:'Part',material:'Cast iron',level:1},
    {id:'000745',name:'Torque Arm',rev:'A',qty:'2',status:'Released',type:'Part',material:'Steel',level:1}
  ];
  function renderBom(filter='') { $('#bom-body').innerHTML = components.filter(x => `${x.id} ${x.name}`.toLowerCase().includes(filter.toLowerCase())).map((x,i) => `<tr data-component="${i}"><td style="padding-left:${10+x.level*20}px">${x.level?'└':'▾'} ${icon(x.type)} <b>${x.name}</b><br><small>${x.id}</small></td><td>${x.rev}</td><td>${x.qty}</td><td><span class="status ${x.status==='Released'?'released':'review'}">${x.status}</span></td></tr>`).join(''); bindDynamic(); }
  const requirements = [
    ['REQ-1024','Operating temperature','The assembly shall operate continuously between −20 °C and 80 °C.','Must'],
    ['REQ-1025','Output torque','The rated output torque shall be no less than 450 Nm.','Must'],
    ['REQ-1028','Ingress protection','The enclosure shall meet IP65 ingress protection requirements.','Must'],
    ['REQ-1031','Service interval','The first service interval shall be at least 10,000 operating hours.','Should'],
    ['REQ-1036','Acoustic emissions','Sound pressure shall remain below 72 dBA at rated load.','Should']
  ];
  function renderRequirements(filter='') { $('#requirements-body').innerHTML = requirements.filter(r => r.join(' ').toLowerCase().includes(filter.toLowerCase())).map((r,i) => `<article class="requirement ${i===0?'selected':''}" data-req="${i}"><b>${r[0]}</b><div><b>${r[1]}</b><small>${r[2]}</small></div><span>${r[3]}</span></article>`).join(''); bindDynamic(); }
  const schedule = [['Concept and planning','E. Meridian',1,18,'done'],['Mechanical design','J. Hansen',12,38,'done'],['Electrical integration','A. Chen',30,28,''],['Design verification','M. Singh',52,25,'risk'],['Release approval','E. Meridian',79,15,'']];
  function renderGantt(){ $('#gantt-body').innerHTML=schedule.map(s=>`<div class="gantt-row"><span><b>${s[0]}</b></span><span>${s[1]}</span><div class="timeline"><i class="bar ${s[4]}" style="grid-column:1/5;margin-left:${s[2]}%;width:${s[3]}%"></i></div></div>`).join(''); }
  function bindDynamic() {
    $$('[data-open-item]').forEach(b => b.onclick = () => { navigate('product'); notify(`Opened ${b.dataset.openItem}`); });
    $$('[data-component]').forEach(row => row.onclick = () => { $$('[data-component]').forEach(r=>r.classList.remove('selected')); row.classList.add('selected'); const x=components[row.dataset.component]; $('#selected-name').textContent=x.name; $('#selected-id').textContent=`${x.id} / ${x.rev}`; $('#detail-type').textContent=x.type; $('#detail-material').textContent=x.material; });
    $$('[data-req]').forEach(row => row.onclick = () => { $$('.requirement').forEach(r=>r.classList.remove('selected')); row.classList.add('selected'); const r=requirements[row.dataset.req]; const inputs=$$('.req-details input'); inputs[0].value=r[0]; inputs[1].value=r[1]; $('.req-details textarea').value=r[2]; });
  }
  async function load() { homeData=await api('/api/home'); renderHome(homeData); renderBom(); renderRequirements(); renderGantt(); }

  $('#login-form').onsubmit = async e => { e.preventDefault(); $('#login-error').textContent=''; const f=new FormData(e.currentTarget); try { const data=await api('/api/auth/login',{method:'POST',body:JSON.stringify({username:f.get('username'),password:f.get('password')})}); localStorage.setItem(TOKEN,data.token); showApp(); await load(); navigate(location.hash.slice(1) || 'home'); } catch(err){ $('#login-error').textContent=err.message; } };
  $('#logout-btn').onclick=()=>{localStorage.removeItem(TOKEN);showLogin()};
  $$('[data-view]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.view)));
  $('#search-btn').onclick=()=>{ const q=$('#global-search').value.trim(); if(!q)return notify('Enter a search term'); navigate('home'); const cards=$$('.object-card'); cards.forEach(c=>c.hidden=!c.textContent.toLowerCase().includes(q.toLowerCase())); notify(`${cards.filter(c=>!c.hidden).length} matching recent objects`); };
  $('#global-search').onkeydown=e=>{if(e.key==='Enter')$('#search-btn').click()};
  $('#bom-filter').oninput=e=>renderBom(e.target.value); $('#req-filter').oninput=e=>renderRequirements(e.target.value);
  $$('.tabs button').forEach(b=>b.onclick=()=>{ $$('.tabs button').forEach(x=>x.classList.toggle('active',x===b)); $$('[data-tab-content]').forEach(x=>x.classList.toggle('hidden',x.dataset.tabContent!==b.dataset.tab)); });
  $('#rotate-btn').onclick=()=>$('#assembly').classList.toggle('rotating'); $('#explode-btn').onclick=e=>{const on=$('#assembly').classList.toggle('exploded');e.currentTarget.textContent=on?'Assemble':'Explode'};
  ['workflow-btn','revise-btn','new-change','add-requirement','save-requirement','add-task','today-btn'].forEach(id=>$('#'+id).onclick=()=>notify({workflow:'Submitted to workflow',revise:'New revision created','new-change':'Change request draft created','add-requirement':'New requirement row added','save-requirement':'Requirement changes saved','add-task':'New schedule task created',today:'Timeline centered on today'}[id.replace('-btn','')]||'Action completed'));
  $('#approve-btn').onclick=e=>{e.currentTarget.textContent='Engineering review approved';e.currentTarget.disabled=true;$('.steps .active').classList.add('done');notify('Workflow advanced to Quality approval')};
  (async()=>{renderBom();renderRequirements();renderGantt();const token=localStorage.getItem(TOKEN);if(!token)return showLogin();try{await api('/api/auth/me');showApp();await load();navigate(location.hash.slice(1)||'home')}catch{localStorage.removeItem(TOKEN);showLogin()}})();
})();
