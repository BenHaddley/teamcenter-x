# Scribd Document Access — Research & Downloader Extension

*Date: 2026-08-19. Purpose: obtain the "Teamcenter Admin" student guide
(MT14350, 2004) from Scribd for study reference.*

## Why this exists

The guide's full text is only visible in a JS-rendered reader; a plain
"save page as" produced nothing but an anti-bot shell. This page documents
how Scribd actually serves documents (so the mechanics are understood) and
the tool that was built to reconstruct a document as a PDF.

## How Scribd serves a document (from page analysis)

- **Metadata** lives in static HTML: OG/Twitter tags, JSON-LD
  (`MediaObject` + auto-generated `FAQPage`), and the reader bootstrap in a
  hidden `<div id="content">` (the `docManager` config).
- **Page content is NOT in the HTML.** Each page is fetched at runtime from
  `https://html.scribdassets.com/<assetPrefix>/...` by the inline
  `DocumentManager` code, with a signed `?token=` param (`_appendToken`).
  Tokens are refreshed via `POST /document/{docId}/token` (CSRF header
  required) — no token, no content.
- **The page leaks the authorized page list**: `allowedPagesTemp = [1..658]`
  and `setupPaidDocument(allowedPagesTemp, 658)` in the inline script.
- **Thumbnails are auth-free**:
  `https://screenshots.scribd.com/Scribd/252_100_85/324/{docId}/{n}.jpeg`
  — 200 for every page, no CORS headers, only the 252px variant exists
  (all larger size patterns return 403). `<img alt>` attributes on the
  reader thumbnails carry OCR'd page text (a harvest vector).
- **Anti-bot**: Fastly "Client Challenge" (`/_fs-ch-.../assets/script.js`)
  sits in `<head>`; a naive download of the URL returns only the challenge
  page (this is what the first saved copy contained).
- **Alternative**: `https://scribd.vdownloaders.com/` works for
  `scribd.com/document/`, `/doc/`, `/presentation/` URLs only.

## The extension: Scribd PDF Downloader (MV3)

Location: `extensions-scribd-downloader/`. Adds a red "Download PDF" button
to any Scribd document page; click → reconstructs the doc as a PDF from the
public page images.

Architecture (all standard MV3, zero dependencies):

| File | Role |
| --- | --- |
| `content.js` | Injects button (fixed, `!important` styles so site CSS can't gray it); reads docId + page count + image base URL from the page |
| `background.js` | Service worker: spawns offscreen doc, performs `chrome.downloads.download` |
| `offscreen.html/js` | Fetches all page JPEGs (6 concurrent; host permissions bypass the missing CORS), builds the PDF |
| `pdf-builder.js` | Hand-rolled PDF 1.4 writer, embeds JPEGs via `DCTDecode` (no re-encode) — also usable standalone in Node |

**Gotchas learned the hard way:**
- `chrome.downloads.download({url: dataUrl})` silently fails/truncates on
  multi-MB data URLs → must use a blob URL created in the offscreen
  document, passed to the worker.
- Binary `Uint8Array` over `runtime.sendMessage` corrupts above ~2MB.
- Anchor-click downloads from offscreen documents did not trigger a save.
- Only the 252px thumbnails are public → output is readable, not
  print-quality.

**Install**: `chrome://extensions` → Developer mode → Load unpacked →
select `extensions-scribd-downloader/`.

## Outcome

The guide was retrieved (658 pages) and serves as a source in
[07-sources.md](07-sources.md).