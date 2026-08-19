/* Minimal dependency-free PDF writer.
 * Embeds JPEG page images directly (DCTDecode, no re-encode), one page per image.
 * Uses the classic PDF 1.4 object + xref layout. Works in a service worker,
 * offscreen document, or Node (TextEncoder is available everywhere). */

function getJpegSize(data) {
  let off = 2;
  while (off + 9 < data.length) {
    if (data[off] !== 0xff) { off++; continue; }
    const marker = data[off + 1];
    if (marker === 0xd8 || marker === 0xff) { off += 2; continue; }
    if (marker >= 0xd0 && marker <= 0xd9) { off += 2; continue; }
    const len = (data[off + 2] << 8) | data[off + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: (data[off + 7] << 8) | data[off + 8], height: (data[off + 5] << 8) | data[off + 6] };
    }
    off += 2 + len;
  }
  return null;
}

/* pages: Array of { data: Uint8Array, width: number, height: number } */
function buildPdf(pages) {
  const encoder = new TextEncoder();
  const n = pages.length;
  const PAGE_W = 612;

  let out = new Uint8Array(0);
  const offsets = [0];
  const append = (s) => {
    const bytes = typeof s === "string" ? encoder.encode(s) : s;
    const merged = new Uint8Array(out.length + bytes.length);
    merged.set(out);
    merged.set(bytes, out.length);
    out = merged;
  };
  const write = (objNum, body) => {
    offsets[objNum] = out.length;
    append(objNum + " 0 obj\n" + body + "\nendobj\n");
  };

  append("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  const pageObj = (i) => 3 + i;
  const imageObj = (i) => 3 + n + i;
  const contentObj = (i) => 3 + 2 * n + i;

  write(1, "<< /Type /Catalog /Pages 2 0 R >>");

  const kids = Array.from({ length: n }, (_, i) => pageObj(i) + " 0 R").join(" ");
  write(2, "<< /Type /Pages /Kids [" + kids + "] /Count " + n + " >>");

  for (let i = 0; i < n; i++) {
    const { width, height } = pages[i];
    const H = Math.round((PAGE_W * height) / width);
    write(pageObj(i), "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + PAGE_W + " " + H + "] " +
      "/Resources << /XObject << /Im0 " + imageObj(i) + " 0 R >> /ProcSet [/PDF /ImageC] >> " +
      "/Contents " + contentObj(i) + " 0 R >>");
  }

  for (let i = 0; i < n; i++) {
    const { data, width, height } = pages[i];
    offsets[imageObj(i)] = out.length;
    append(imageObj(i) + " 0 obj\n<< /Type /XObject /Subtype /Image /Width " + width + " /Height " + height +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + data.length + " >>\nstream\n");
    append(data);
    append("\nendstream\nendobj\n");
  }

  for (let i = 0; i < n; i++) {
    const { width, height } = pages[i];
    const H = Math.round((PAGE_W * height) / width);
    const body = "q\n" + PAGE_W + " 0 0 " + H + " 0 0 cm\n/Im0 Do\nQ";
    const bytes = encoder.encode(body);
    write(contentObj(i), "<< /Length " + bytes.length + " >>\nstream\n" + body + "\nendstream");
  }

  const size = 3 + 3 * n;
  const xrefPos = out.length;
  append("xref\n0 " + size + "\n0000000000 65535 f \n");
  for (let i = 1; i < size; i++) {
    append(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  }
  append("trailer\n<< /Size " + size + " /Root 1 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF");

  return out;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { buildPdf, getJpegSize };
}