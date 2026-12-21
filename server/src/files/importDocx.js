// DOCX -> blocks. Reads word/document.xml directly (via JSZip) so we keep exact
// control over what is preserved: title, headings, bullet and numbered lists,
// bold, italic and all Unicode text (Hindi/Devanagari). Everything else is
// listed in an import report shown to the user (Task 2: import limitations).
import JSZip from 'jszip';
import { newBlockId, normalizeRuns } from '../docs/blocks.js';

const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

const attr = (xml, tag, name = 'w:val') => {
  const m = xml.match(new RegExp(`<${tag}\\b[^>]*?${name}="([^"]*)"`));
  return m ? m[1] : null;
};

// <w:b/>, <w:b w:val="true"/> => on; <w:b w:val="0"/> / "false" => off
function flag(rPr, tag) {
  const m = rPr.match(new RegExp(`<w:${tag}(\\s[^>]*)?/>`));
  if (!m) return false;
  const v = (m[1] || '').match(/w:val="([^"]*)"/);
  return !v || !['0', 'false', 'off'].includes(v[1]);
}

function parseStyles(xml) {
  const styles = {};
  for (const m of xml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const [, id, body] = m;
    styles[id] = {
      name: (attr(body, 'w:name') || id).toLowerCase(),
      numId: attr(body, 'w:numId'),
      basedOn: attr(body, 'w:basedOn'),
    };
  }
  return styles;
}

function parseNumbering(xml) {
  const abstract = {};
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const levels = {};
    for (const l of m[2].matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
      levels[l[1]] = attr(l[2], 'w:numFmt') || 'decimal';
    }
    abstract[m[1]] = levels;
  }
  const nums = {};
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    nums[m[1]] = abstract[attr(m[2], 'w:abstractNumId')] || {};
  }
  return nums;
}

function headingLevel(styleId, styles) {
  const name = styles[styleId]?.name || styleId?.toLowerCase() || '';
  if (name === 'title') return 'title';
  const m = name.match(/^heading\s*(\d)$/) || (styleId || '').match(/^Heading(\d)$/);
  return m ? Number(m[1]) : null;
}

/**
 * @returns {{ content: {blocks}, report: {preserved: string[], notImported: string[], stats} }}
 */
export async function importDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const docXml = await zip.file('word/document.xml')?.async('string');
  if (!docXml) throw new Error('Not a valid Word document (word/document.xml missing)');
  const styles = parseStyles((await zip.file('word/styles.xml')?.async('string')) || '');
  const numbering = parseNumbering((await zip.file('word/numbering.xml')?.async('string')) || '');

  const notImported = new Set();
  const stats = { paragraphs: 0, headings: 0, bullets: 0, numbered: 0, bold: 0, italic: 0 };
  if (/<w:tbl>/.test(docXml)) notImported.add('Table layout (table text is kept as plain paragraphs)');
  if (/<w:drawing>|<w:pict>/.test(docXml)) notImported.add('Images and drawings');
  if (/<w:ins\b|<w:del\b/.test(docXml)) notImported.add('Tracked changes (current text is imported)');
  if (/<w:footnoteReference|<w:endnoteReference/.test(docXml)) notImported.add('Footnotes and endnotes');
  if (/<w:commentReference/.test(docXml)) notImported.add('Word comments');
  if (/<w:u\b/.test(docXml)) notImported.add('Underline');
  if (/<w:color\b|<w:highlight\b|<w:sz\b/.test(docXml)) notImported.add('Font colour, size and highlighting');
  for (const f of Object.keys(zip.files)) {
    if (/^word\/(header|footer)\d*\.xml$/.test(f)) {
      const x = await zip.file(f).async('string');
      if (/<w:t[ >]/.test(x)) notImported.add('Page headers and footers');
    }
  }
  notImported.add('Fonts, margins and page breaks (Word decides these on export)');

  const blocks = [];
  // Drop deleted text from tracked changes before reading paragraphs.
  const body = docXml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');
  for (const pm of body.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const p = pm[1] || '';
    const pPr = (p.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [])[1] || '';
    const styleId = attr(pPr, 'w:pStyle');
    const runs = [];
    for (const rm of p.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
      const r = rm[1];
      const rPr = (r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/) || [])[1] || '';
      let text = '';
      for (const tm of r.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)) {
        text += tm[1] !== undefined ? decode(tm[1]) : tm[0] === '<w:tab/>' ? '\t' : ' ';
      }
      if (!text) continue;
      const run = { text };
      if (flag(rPr, 'b')) { run.bold = true; stats.bold++; }
      if (flag(rPr, 'i')) { run.italic = true; stats.italic++; }
      runs.push(run);
    }
    const norm = normalizeRuns(runs);
    if (!norm.length || !norm.map((r) => r.text).join('').trim()) continue;

    let type = 'paragraph';
    let level;
    const h = headingLevel(styleId, styles);
    const numId = attr(pPr, 'w:numId') || styles[styleId]?.numId;
    if (h === 'title') type = 'title';
    else if (h) { type = 'heading'; level = h; stats.headings++; }
    else if (numId && numId !== '0') {
      const ilvl = attr(pPr, 'w:ilvl') || '0';
      const fmt = numbering[numId]?.[ilvl];
      const styleName = styles[styleId]?.name || '';
      const isBullet = fmt ? fmt === 'bullet' : /bullet/.test(styleName);
      type = isBullet ? 'bullet' : 'number';
      stats[isBullet ? 'bullets' : 'numbered']++;
    } else if (/list bullet/.test(styles[styleId]?.name || '')) { type = 'bullet'; stats.bullets++; }
    else if (/list number/.test(styles[styleId]?.name || '')) { type = 'number'; stats.numbered++; }
    stats.paragraphs++;
    blocks.push({ blockId: newBlockId(), type, ...(level ? { level } : {}), runs: norm });
  }

  return {
    content: { blocks },
    report: {
      preserved: ['Text (including Hindi)', 'Title and headings', 'Bulleted lists', 'Numbered lists', 'Bold', 'Italic'],
      notImported: [...notImported],
      stats,
    },
  };
}

/** Flat paragraph list (for citations and search) from imported blocks. */
export function blocksToParagraphs(content) {
  return content.blocks.map((b, idx) => ({
    idx,
    kind: b.type,
    text: b.runs.map((r) => r.text).join(''),
  }));
}
