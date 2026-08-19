/* Page behaviors: tabs, tree, facets, search, checkout, inbox, modals, toasts. */

function toast(msg, kind) {
  const wrap = document.getElementById("toast-wrap");
  if (!wrap) return;
  const t = document.createElement("div");
  t.className = "toast" + (kind ? " " + kind : "");
  t.textContent = msg;
  wrap.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

function openModal(title, bodyHtml, okLabel, onOk) {
  const root = document.getElementById("modal-root");
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal">
        <div class="modal-head">${title}</div>
        <div class="modal-body">${bodyHtml}</div>
        <div class="modal-foot">
          <button class="btn" id="m-cancel">Cancel</button>
          <button class="btn primary" id="m-ok">${okLabel}</button>
        </div>
      </div>
    </div>`;
  root.querySelector("#m-cancel").addEventListener("click", () => (root.innerHTML = ""));
  root.querySelector("#m-ok").addEventListener("click", () => {
    onOk && onOk();
    root.innerHTML = "";
  });
  root.querySelector(".modal-backdrop").addEventListener("click", (e) => {
    if (e.target === root.querySelector(".modal-backdrop")) root.innerHTML = "";
  });
}

/* ---------- tabs ---------- */

document.querySelectorAll(".tabbar").forEach((bar) => {
  bar.addEventListener("click", (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    bar.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    const scope = bar.dataset.scope || "";
    document.querySelectorAll("[data-tab-panel]").forEach((p) => {
      p.classList.toggle("active", p.dataset.tabPanel === tab.dataset.tab && (!scope || p.closest(scope)));
    });
  });
});

/* ---------- BOM tree ---------- */

document.querySelectorAll(".toggler").forEach((t) => {
  t.addEventListener("click", () => {
    const li = t.closest("li");
    li.classList.toggle("node-open", li.classList.contains("node-closed"));
    li.classList.toggle("node-closed", !li.classList.contains("node-open"));
    if (!li.classList.contains("node-open")) li.classList.add("node-closed");
  });
});

/* ---------- item page: checkout / properties / status ---------- */

const ITEM_ROW = ["BOM-0001234", "Drivetrain Assembly", "Released"];

function renderItemStatus() {
  const st = document.getElementById("item-status");
  if (!st) return;
  st.textContent = ITEM_ROW[2];
  st.className = "chip " + (ITEM_ROW[2] === "Released" ? "ok" : "warn");
  const checkedOut = ITEM_ROW[2] === "Checked Out";
  document.getElementById("btn-checkout").style.display = checkedOut ? "none" : "";
  document.getElementById("btn-checkin").style.display = checkedOut ? "" : "none";
  document.getElementById("owner-val").textContent = checkedOut ? "J. Haddley" : "S. Chen";
}

const btnCheckout = document.getElementById("btn-checkout");
if (btnCheckout) {
  btnCheckout.addEventListener("click", () => {
    openModal(
      "Check Out",
      `<p>Reserve <b>BOM-0001234</b> (Drivetrain Assembly) for editing?</p>
       <p class="muted" style="margin-top:8px">While checked out, other users can view but not modify this item.</p>`,
      "Check Out",
      () => {
        ITEM_ROW[2] = "Checked Out";
        renderItemStatus();
        toast("Checked out BOM-0001234", "ok");
      }
    );
  });
}

const btnCheckin = document.getElementById("btn-checkin");
if (btnCheckin) {
  btnCheckin.addEventListener("click", () => {
    openModal(
      "Check In",
      `<p>Check in <b>BOM-0001234</b> and release a new revision?</p>
       <label style="display:block;margin-top:10px">Revision note
         <textarea rows="2" id="m-note">Updated gear ratio per ECO-0042</textarea>
       </label>`,
      "Check In",
      () => {
        ITEM_ROW[2] = "Released";
        renderItemStatus();
        toast("Checked in BOM-0001234 (rev C)", "ok");
      }
    );
  });
}

document.addEventListener("DOMContentLoaded", renderItemStatus);

/* ---------- search page ---------- */

const FACET = {
  type: ["Item", "Item Revision", "Document", "Dataset", "Workflow Task"],
  status: ["Released", "In Work", "Checked Out", "Pending Approval"],
  owner: ["J. Haddley", "S. Chen", "M. Okafor", "A. Petrova"],
};

const SEED_ROWS = [
  ["BOM-0001234", "Drivetrain Assembly", "Item Revision", "Released", "C", "S. Chen"],
  ["BOM-0001234/A", "Drivetrain Assembly", "Item Revision", "Released", "A", "S. Chen"],
  ["DOC-0005789", "Torque Specification", "Document", "Released", "B", "J. Haddley"],
  ["DAT-0031122", "Differential Case - STEP", "Dataset", "Checked Out", "C", "J. Haddley"],
  ["ECO-0042", "Change gear ratio - diff case", "Workflow Task", "Pending Approval", "1", "M. Okafor"],
  ["ITEM-0055771", "Housing - Final Assembly", "Item Revision", "In Work", "B", "A. Petrova"],
  ["DOC-0009991", "Assembly Manual - 4WD", "Document", "In Work", "D", "S. Chen"],
  ["DAT-0088456", "Simulation - NVH Report", "Dataset", "Released", "A", "M. Okafor"],
  ["ECO-0007", "Replace seals kit", "Workflow Task", "Pending Approval", "2", "A. Petrova"],
  ["ITEM-0001101", "Pinion Shaft", "Item Revision", "Released", "A", "S. Chen"],
];

let currentRows = [...SEED_ROWS];

function drawResults() {
  const tb = document.getElementById("results-tbody");
  if (!tb) return;
  tb.innerHTML = currentRows
    .map(
      (r) => `<tr data-item="${r[0]}" style="cursor:pointer">
        <td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td>
        <td><span class="chip ${r[3] === "Released" ? "ok" : r[3] === "Pending Approval" ? "warn" : "blue"}">${r[3]}</span></td>
        <td>${r[4]}</td><td>${r[5]}</td>
      </tr>`
    )
    .join("") || `<tr><td colspan="6" class="empty">No results</td></tr>`;
  const count = document.getElementById("result-count");
  if (count) count.textContent = currentRows.length + " results";
}

function applyFilters() {
  const q = (new URLSearchParams(location.search).get("q") || "").toLowerCase();
  const active = (name) =>
    [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((c) => c.value);
  const t = new Set(active("f-type")), s = new Set(active("f-status")), o = new Set(active("f-owner"));
  currentRows = SEED_ROWS.filter((r) => {
    if (q && !(r[0] + " " + r[1] + " " + r[2]).toLowerCase().includes(q)) return false;
    if (t.size && !t.has(r[2])) return false;
    if (s.size && !s.has(r[3])) return false;
    if (o.size && !o.has(r[5])) return false;
    return true;
  });
  drawResults();
}

const facetBox = document.getElementById("facet-box");
if (facetBox) {
  facetBox.innerHTML = Object.entries(FACET)
    .map(
      ([key, values]) => `
      <div class="facet">
        <h4>${key}</h4>
        ${values.map((v) => `<label><input type="checkbox" name="f-${key}" value="${v}"> ${v}</label>`).join("")}
      </div>`
    )
    .join("");
  facetBox.addEventListener("change", applyFilters);
  applyFilters();
  const qInput = document.getElementById("q-input");
  if (qInput) {
    qInput.value = new URLSearchParams(location.search).get("q") || "";
    qInput.addEventListener("input", () => {
      const url = new URL(location.href);
      qInput.value ? url.searchParams.set("q", qInput.value) : url.searchParams.delete("q");
      history.replaceState(null, "", url);
      applyFilters();
    });
  }
  const tb = document.getElementById("results-tbody");
  if (tb) {
    tb.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-item]");
      if (tr) location.href = "item.html?item=" + encodeURIComponent(tr.dataset.item);
    });
  }
}

/* ---------- inbox ---------- */

const tasks = [
  { id: "T-001", name: "Approve ECO-0042 - Change gear ratio", type: "Change Notice", owner: "M. Okafor", due: "2026-08-21" },
  { id: "T-002", name: "Review DOC-0009991 - Assembly Manual", type: "Document Review", owner: "S. Chen", due: "2026-08-22" },
  { id: "T-003", name: "Release ITEM-0001101 - Pinion Shaft", type: "Release Task", owner: "A. Petrova", due: "2026-08-23" },
];

function renderTasks() {
  const list = document.getElementById("task-list");
  if (!list) return;
  list.innerHTML = tasks
    .map(
      (t) => `
      <div class="task-row" data-id="${t.id}">
        <div class="t-ic">${ICONS.tasks}</div>
        <div class="t-main">
          <div class="t-title">${t.name}</div>
          <div class="t-meta">${t.type} &middot; from ${t.owner} &middot; due ${t.due}</div>
        </div>
        <div class="t-actions">
          <button class="btn primary t-approve">Approve</button>
          <button class="btn t-reject">Reject</button>
        </div>
      </div>`
    )
    .join("") || `<div class="empty"><div class="e-ic">&#10003;</div>All tasks complete.</div>`;
  const badge = document.getElementById("rail-inbox-badge");
  if (badge) badge.textContent = tasks.length;
  if (tasks.length === 0 && badge) badge.remove();
}

const taskList = document.getElementById("task-list");
if (taskList) {
  taskList.addEventListener("click", (e) => {
    const row = e.target.closest(".task-row");
    if (!row) return;
    const action = e.target.closest(".t-approve") ? "approve" : e.target.closest(".t-reject") ? "reject" : null;
    if (!action) return;
    const id = row.dataset.id;
    openModal(
      action === "approve" ? "Approve Task" : "Reject Task",
      `<p>${action === "approve" ? "Approve" : "Reject"} task <b>${id}</b>?</p>
       <label style="display:block;margin-top:10px">Comment
         <textarea rows="2" id="m-comment">${action === "approve" ? "Approved - looks good." : ""}</textarea>
       </label>`,
      action === "approve" ? "Approve" : "Reject",
      () => {
        tasks.splice(tasks.findIndex((t) => t.id === id), 1);
        renderTasks();
        toast(`Task ${id} ${action}d`, action === "approve" ? "ok" : "err");
        if (action === "approve" && tasks.length === 0) toast("Inbox empty - workflow complete", "ok");
      }
    );
  });
  renderTasks();
}