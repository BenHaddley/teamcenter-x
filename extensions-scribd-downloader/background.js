/* Service worker: brokers between the content script and the offscreen
 * document. The offscreen builds the PDF and returns a blob URL; this worker
 * performs the final download via chrome.downloads (the documented MV3
 * pattern for large downloads). */

let offscreenTabId = null;
let offscreenReady = false;

async function getOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.length === 0) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["BLOBS"],
      justification: "Assemble the PDF blob from downloaded page images"
    });
    offscreenReady = false;
  }
  if (!offscreenReady) {
    await new Promise((resolve) => {
      const t = setInterval(() => {
        if (offscreenReady) { clearInterval(t); resolve(); }
      }, 100);
      setTimeout(() => { clearInterval(t); resolve(); }, 5000);
    });
  }
}

function notifyTab(msg) {
  if (offscreenTabId != null) {
    chrome.tabs.sendMessage(offscreenTabId, msg).catch(() => {});
    offscreenTabId = null;
  }
}

function finishDownload() {
  chrome.offscreen.closeDocument().catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "ready") {
    offscreenReady = true;
    return;
  }
  if (msg.type === "dl") {
    offscreenTabId = sender.tab?.id ?? null;
    getOffscreen()
      .then(() => {
        chrome.runtime.sendMessage({ ...msg, type: "dl-start" }, (resp) => {
          if (chrome.runtime.lastError) sendResponse({ error: chrome.runtime.lastError.message });
          else sendResponse(resp);
        });
      })
      .catch((e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === "dl-ready") {
    chrome.downloads
      .download({ url: msg.url, filename: msg.filename, saveAs: false, conflictAction: "uniquify" })
      .then((id) => {
        notifyTab({ type: "dl-done", saved: msg.saved, total: msg.total, filename: msg.filename, downloadId: id });
        finishDownload();
        sendResponse({ ok: true });
      })
      .catch((e) => {
        notifyTab({ type: "dl-fail", error: String(e) });
        finishDownload();
        sendResponse({ ok: true });
      });
    return true;
  }
  if (msg.type === "progress" && offscreenTabId != null) {
    chrome.tabs.sendMessage(offscreenTabId, { type: "progress", done: msg.done, total: msg.total }).catch(() => {});
  }
});