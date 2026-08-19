# Captured material from the live Teamcenter X trial (VM)

Date: 2026-08-19 · VM: VIRTUAL-S5OLE7N via Amazon DCV · App: http://localhost:3000 (trial)
Capture method: Chrome devtools console on the VM + omnibox `javascript:` document.write dumps,
screenshot + OCR (the console `copy()` → DCV clipboard bridge did NOT work).

## Status
- [x] Login page HTML + all 29 aw-login CSS rules + computed styles (earlier session)
- [x] Landing header / left nav / search structure + CSS + computed styles (earlier session)
- [x] Recent panel HTML: summary, section title, command bar (REAL icon SVGs), celllist widget start
- [ ] Recent panel item cards (rest of the list — the dump was interrupted)
- [ ] Favorites / Tasks / Discussions panels HTML
- [ ] Full card HTML + thumbnail asset URLs (`assets/image/*.svg`)
- [ ] Card CSS rules (aw-widgets-celllist, aw-layout-cell, sw-cell-valName)
- [ ] Item detail page (click a card): toolbar, tabs, property grid
- [ ] Explorer tree / Inbox / Discussions / Favorites views
- [ ] Search type-ahead + results
- [ ] Welcome / UI tour content
- [ ] Download the actual thumbnail SVGs (navigate VM browser to each `assets/image/*.svg` URL)

## New facts captured this session
- The item cards are `<li role="option">` rows inside `<ul role="listbox" class="aw-widgets-celllistWidget sw-column flex-shrink">`
  inside `<div class="aw-base-scrollPanel sw-adaptivelist-wrap">` inside `<div class="sw-section sw-section-content sw-column ">`.
- Card layout: `.sw-row.aw-widgets-celllistItemContainer.aw-widgets-droptable` > `.aw-default-cell.sw-row` >
  `.sw-cell-image` (`<img class="aw-base-icon aw-type-icon" src="assets/image/typeSecurityProjectCollection48.svg">`) +
  `.sw-column.justify-center` > `.aw-widgets-cellListCellTitleBlock` > `.aw-base-normal` >
  `span.aw-widgets-celllistCellTitle[displayval]` + `label.sw-cell-valName[displayval]` + `.sw-defaultCell-properties`.
- Thumbnails are SVG files under the app's `assets/image/` (e.g. `typeSecurityProjectCollection48.svg`).
- Recent panel: `<details caption="Recent" data-locator="titlekey-undefined">` with
  `<summary class="sw-column sw-panel-summary notCollapsible">`.
- Command bar buttons (real SVG paths, 24x24 for cmdFullScreen):
  - AwFullScreenEnter / cmdFullScreen: `M1 7H0V0h7v1H1zM24 7h-1V1h-6V0h7zM24 24h-7v-1h6-6h1zM7 24H0v-7h1v6h6z`
  - Awp0LayoutCardViewSwitcher (aria-label "Auto") / cmdAutoViewMode: `M12 15a3 3 0 0 1-2.23-1H11v-1H8v3h1v-1.361A4 4 0 0 0 12 16c2.206 0 4-1.794 4-4h-1c0 1.654-1.346 3-3 3M15 8v1.366A4 4 0 0 0 12 8c-2.206 0-4 1.794-4 4h1c0-1.654 1.346-3 3-3 .861 0 1.658.376 2.22 1H13v1h3V8zM0 4h5V0H0zm1-3h3v2H1zM6 1h5v1H6zM6 6h5v1H6zM0 9h5V5H0zm1-3h3v2H1z`
    with a stacked chevron (`.aw-widgets-groupCommandStack` + miscDownArrow_uxRefresh `m2 4 4 4 4-4z`).
- App console errors: `viewmodel/naturallanguageSearchViewModel does not exist!` (library dynamic-services.c8ee6bf.js)
  — explains the "112 Issues" badge.
- The console `copy()` clipboard bridge to the local machine does NOT work with this DCV client.

## Environment notes
- The DCV canvas screenshot API (`page.screenshot`) times out when the stream stalls; `canvas.toDataURL()` works
  (but returns black when the VM display is off).
- The VM session drops ("Transport error") and needs re-login: MENTOR\a7b98b05 / w+p+nmQDhnO7xZknRq/xIb56Q7g=
- The session-extension dialog ("Would you like another hour? Yes/No") — Yes at ~(527,541).
- The VM tab's app keeps logged-in state in localStorage; the app login is ed/ed.
- document.write dump recipe (omnibox):
  `javascript:(()=>{document.write('<pre style="font-size:16px;white-space:pre-wrap;word-break:break-all">'+EXPR.replace(/></g,'>\n<').replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</pre>')})()`
  then screenshot the white text page, PageDown to scroll, OCR at 150%.
