/* Content script: injects a "Download PDF" button into the Scribd toolbar.
 * Runs in the isolated world; all fetching/PDF work happens in the
 * background/offscreen context where host permissions bypass CORS. */

const DEFAULT_IMG_BASE = "https://screenshots.scribd.com/Scribd/252_100_85/324/";

let button = null;
let downloading = false;

function getDocInfo() {
  const m = location.pathname.match(/^\/(?:document|doc|presentation|book)\/(\d+)/);
  if (!m) return null;
  const docId = m[1];

  let pages = null;
  const inlineScript = document.querySelector("#content script")?.textContent || "";
  const arrMatch = inlineScript.match(/allowedPagesTemp\s*=\s*\[([\d,\s]+)\]/);
  if (arrMatch) {
    pages = arrMatch[1].split(",").filter((s) => s.trim() !== "").length;
  }
  if (!pages) {
    const paidMatch = inlineScript.match(/setupPaidDocument\([^,]+,\s*(\d+)\s*\)/);
    if (paidMatch) pages = parseInt(paidMatch[1], 10);
  }
  if (!pages) {
    const pageMatch = document.body.innerText.match(/(\d[\d,]*)\s+pages?/i);
    if (pageMatch) pages = parseInt(pageMatch[1].replace(/,/g, ""), 10);
  }

  let imgBase = DEFAULT_IMG_BASE;
  const thumbSrc = document.querySelector("img.thumbnail, [data-page] img")?.src || "";
  const baseMatch = thumbSrc.match(/^(https:\/\/screenshots\.scribd\.com\/Scribd\/[^/]+\/[^/]+\/)\d+\/\d+\.jpeg/);
  if (baseMatch) imgBase = baseMatch[1];

  const title = (document.title || "").replace(/\s*\|?\s*Scribd.*$/i, "").replace(/[\\/:*?"<>|]/g, "").trim() || "document";

  return { docId, pages, imgBase, title };
}

function startDownload(info) {
  downloading = true;
  setButtonLabel("Downloading 0/" + info.pages + "...");
  chrome.runtime.sendMessage({ type: "dl", ...info }, (resp) => {
    if (chrome.runtime.lastError) {
      downloading = false;
      setButtonLabel("Failed: " + chrome.runtime.lastError.message);
      setTimeout(() => setButtonLabel("Download PDF"), 8000);
    }
  });
}

function setButtonLabel(text) {
  if (button) button.textContent = text;
}

function makeButton() {
  button = document.createElement("button");
  button.textContent = "Download PDF";
  button.id = "scribd-pdf-dl";
  button.setAttribute("type", "button");
  button.style.cssText = [
    "all: initial !important;",
    "position: fixed !important;",
    "top: 12px !important;",
    "right: 12px !important;",
    "z-index: 2147483647 !important;",
    "background: #fb5454 !important;",
    "color: #fff !important;",
    "border: none !important;",
    "border-radius: 4px !important;",
    "padding: 8px 16px !important;",
    "font: 600 13px/1.2 Arial, sans-serif !important;",
    "cursor: pointer !important;",
    "white-space: nowrap !important;",
    "opacity: 1 !important;",
    "pointer-events: auto !important;",
    "box-shadow: 0 2px 6px rgba(0,0,0,.3) !important;"
  ].join("");
  console.log("[scribd-pdf-dl] button injected, doc info:", getDocInfo());
  button.addEventListener("click", () => {
    if (downloading) return;
    const info = getDocInfo();
    console.log("[scribd-pdf-dl] click, doc info:", info);
    if (!info) {
      setButtonLabel("Not a Scribd document page");
      return;
    }
    if (!info.pages) {
      setButtonLabel("Could not determine page count");
      return;
    }
    startDownload(info);
  });

  document.body.appendChild(button);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "progress") {
    setButtonLabel("Downloading " + msg.done + "/" + msg.total + "...");
  } else if (msg.type === "dl-done") {
    downloading = false;
    setButtonLabel("Done - " + msg.saved + " pages -> " + msg.filename);
    setTimeout(() => setButtonLabel("Download PDF"), 10000);
  } else if (msg.type === "dl-fail") {
    downloading = false;
    setButtonLabel("Failed: " + msg.error);
    setTimeout(() => setButtonLabel("Download PDF"), 10000);
  }
});

let tries = 0;
const interval = setInterval(() => {
  if (document.body && !document.querySelector("#scribd-pdf-dl")) makeButton();
  if (++tries > 40) clearInterval(interval);
}, 500);