// PDF -> paragraphs (for citations, the review table and search) using pdf.js.
// Lines are grouped into paragraphs by vertical gaps and font-size changes.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export async function extractPdfParagraphs(buffer) {
  const data = new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  const task = getDocument({ data, isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
  const pdf = await task.promise;
  const paragraphs = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const tc = await page.getTextContent();
    // Build lines: items sharing (roughly) the same baseline.
    const lines = [];
    for (const item of tc.items) {
      if (!('str' in item)) continue;
      const y = item.transform[5];
      const x = item.transform[4];
      const size = Math.round(Math.hypot(item.transform[2], item.transform[3]) * 10) / 10;
      let line = lines.find((l) => Math.abs(l.y - y) < 2);
      if (!line) {
        line = { y, size, parts: [] };
        lines.push(line);
      }
      line.size = Math.max(line.size, size);
      line.parts.push({ x, str: item.str, hasEOL: item.hasEOL });
    }
    lines.sort((a, b) => b.y - a.y);
    let current = null;
    let prev = null;
    for (const line of lines) {
      const text = line.parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.str)
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;
      const gap = prev ? prev.y - line.y : 0;
      const newPara =
        !current ||
        Math.abs(line.size - current.size) > 0.6 ||
        gap > line.size * 1.75;
      if (newPara) {
        current = { page: pageNo, size: line.size, text };
        paragraphs.push(current);
      } else {
        current.text += (current.text.endsWith('-') ? '' : ' ') + text;
      }
      prev = line;
    }
  }
  await task.destroy();
  const bodySize = mostCommon(paragraphs.map((p) => p.size));
  return paragraphs.map((p, idx) => ({
    idx,
    kind: p.size > bodySize + 1 ? 'heading' : 'paragraph',
    text: p.text,
    page: p.page,
  }));
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best = values[0];
  for (const [v, c] of counts) if (c > (counts.get(best) || 0)) best = v;
  return best;
}
