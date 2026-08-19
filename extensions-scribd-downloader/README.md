# Scribd PDF Downloader (Chromium extension)

Adds a **Download PDF** button to Scribd document pages. Click it and the
extension reconstructs the document as a PDF from Scribd's public page images
and saves it — no account or subscription needed.

## Install

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`scribd-downloader`).
4. Open any Scribd document (e.g. `https://www.scribd.com/document/365529518/Teamcenter-Admin`).

## Usage

- A red **Download PDF** button appears in the page toolbar (floating top-right
  as a fallback). Click it.
- The button shows progress (e.g. "Downloading 300/658..."), then the PDF
  downloads automatically as `<document title>.pdf`.

## How it works

1. `content.js` reads the document id, page count, and screenshot base URL from
   the page (Scribd leaks all of these in the reader bootstrap / thumbnails).
2. `background.js` (service worker) spawns an offscreen document.
3. `offscreen.js` fetches every page image from
   `https://screenshots.scribd.com/Scribd/252_100_85/324/<docId>/<n>.jpeg`
   (6 concurrent fetches; extension `host_permissions` bypass CORS).
4. `pdf-builder.js` writes a dependency-free PDF 1.4 file, embedding each JPEG
   directly (`DCTDecode`, no re-encode).
5. The offscreen document triggers the browser download.

## Limitations

- Public screenshots are 252 px wide — that is the maximum resolution
  available without an account. It's readable but not print-quality.
- Documents whose screenshots are not public (some user uploads) will have
  missing pages silently skipped.
- Requires Chrome 116+ (`chrome.runtime.getContexts`).

## Files

- `manifest.json` — MV3 manifest
- `content.js` — button + doc metadata extraction
- `background.js` — service worker, offscreen lifecycle
- `offscreen.html` / `offscreen.js` — fetching + download trigger
- `pdf-builder.js` — minimal PDF writer (also usable standalone in Node)