/* Offscreen document: fetches all page images (host permissions bypass CORS),
 * assembles the PDF, and hands the bytes to the service worker, which performs
 * the actual download via chrome.downloads. */

const CONCURRENCY = 6;

async function fetchPage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

async function downloadAll(docId, pages, imgBase) {
  const queue = Array.from({ length: pages }, (_, i) => i + 1);
  const results = new Array(pages);
  let done = 0;

  const worker = async () => {
    while (queue.length > 0) {
      const p = queue.shift();
      try {
        results[p - 1] = { data: await fetchPage(imgBase + docId + "/" + p + ".jpeg") };
      } catch (e) {
        results[p - 1] = { data: null, error: String(e) };
      }
      done++;
      if (done % 10 === 0 || done === pages) {
        chrome.runtime.sendMessage({ type: "progress", done, total: pages }).catch(() => {});
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results.filter((r) => r && r.data);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "dl-start") {
    (async () => {
      try {
        const imgs = await downloadAll(msg.docId, msg.pages, msg.imgBase);
        const pages = imgs.map((im) => {
          const size = getJpegSize(im.data);
          return { data: im.data, width: size.width, height: size.height };
        });
        const pdf = buildPdf(pages);
        const filename = (msg.title || "document").replace(/\.pdf$/i, "") + ".pdf";
        const url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
        chrome.runtime.sendMessage({
          type: "dl-ready",
          url,
          filename,
          saved: pages.length,
          total: msg.pages
        }).catch(() => {});
        sendResponse({ saved: pages.length, total: msg.pages });
      } catch (e) {
        chrome.runtime.sendMessage({ type: "dl-fail", error: String(e) }).catch(() => {});
        sendResponse({ error: String(e) });
      }
    })();
    return true;
  }
});

chrome.runtime.sendMessage({ type: "ready" }).catch(() => {});