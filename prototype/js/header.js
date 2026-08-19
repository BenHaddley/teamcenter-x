/* Shared chrome: top bar + left icon rail, injected on every page.
   Active page is set via <body data-page="index|search|item|inbox">. */

const PAGES = {
  index:  ["index.html", "Home"],
  search: ["search.html", "Search"],
  item:   ["item.html", "Item"],
  inbox:  ["inbox.html", "My Inbox"],
};

const ICONS = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 11l9-8 9 8"/><path d="M5 9.5V21h14V9.5"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12l3-7h12l3 7v8H3z"/><path d="M3 12h5l2 3h4l2-3h5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l2.7 5.6 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 2.9 1.2-6.2L3 9.4l6.3-.8z"/></svg>',
  tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
};

const pageKey = document.body.dataset.page || "index";
const current = PAGES[pageKey] || PAGES.index;

function chromeHtml() {
  const rail = Object.entries(PAGES)
    .map(([key, [, label]]) => {
      const icon = ICONS[key === "search" ? "search" : key === "inbox" ? "inbox" : key === "item" ? "tasks" : "home"];
      const badge = key === "inbox" ? '<span class="badge" id="rail-inbox-badge">3</span>' : "";
      return `<button class="rail-btn${key === pageKey ? " active" : ""}" data-nav="${key}" title="${label}">${icon}${badge}</button>`;
    })
    .join("");

  return `
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">Tc</div>
      <div class="brand-name">Teamcenter X <small>Active Workspace</small></div>
    </div>
    <div class="search-global">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg>
      <input id="global-search" type="text" placeholder="Search: items, files, tasks...  (press Enter)">
    </div>
    <div class="user-menu">
      <span class="user-name">J. Haddley</span>
      <div class="avatar">JH</div>
    </div>
  </header>
  <div class="layout">
    <nav class="rail">${rail}</nav>
    <main class="main">`;
}

function chromeEndHtml() {
  return `</main></div>
  <div class="toast-wrap" id="toast-wrap"></div>
  <div id="modal-root"></div>`;
}

document.addEventListener("DOMContentLoaded", () => {
  document.body.insertAdjacentHTML("afterbegin", chromeHtml());
  document.body.insertAdjacentHTML("beforeend", chromeEndHtml());

  document.querySelectorAll(".rail-btn[data-nav]").forEach((b) => {
    b.addEventListener("click", () => {
      const [href] = PAGES[b.dataset.nav];
      if (href) location.href = href;
    });
  });

  const gs = document.getElementById("global-search");
  if (gs) {
    gs.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && gs.value.trim()) {
        location.href = "search.html?q=" + encodeURIComponent(gs.value.trim());
      }
    });
  }
});