// blocks -> DOCX (docx npm package). Keeps title, headings, bullet lists,
// numbered lists (real Word numbering, restarting per list), bold, italic and
// Unicode text. Hindi uses a complex-script font (Nirmala UI / Mangal).
// Fonts, margins and page breaks are left to Word (allowed by the brief).
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, LevelFormat,
} from 'docx';

const HEADINGS = {
  1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4, 5: HeadingLevel.HEADING_5, 6: HeadingLevel.HEADING_6,
};

const FONT = { ascii: 'Calibri', hAnsi: 'Calibri', cs: 'Nirmala UI', eastAsia: 'Calibri' };

const runs = (block) =>
  (block.runs || []).map((r) => new TextRun({ text: r.text, bold: !!r.bold, italics: !!r.italic, font: FONT }));

export async function exportDocx(content, { title = 'Document' } = {}) {
  const children = [];
  let numberInstance = 0;
  let prevType = null;
  for (const b of content.blocks || []) {
    if (b.type === 'number' && prevType !== 'number') numberInstance += 1;
    prevType = b.type;
    switch (b.type) {
      case 'title':
        children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: runs(b) }));
        break;
      case 'heading':
        children.push(new Paragraph({ heading: HEADINGS[b.level || 2] || HeadingLevel.HEADING_2, children: runs(b) }));
        break;
      case 'bullet':
        children.push(new Paragraph({ numbering: { reference: 'lw-bullet', level: 0 }, children: runs(b) }));
        break;
      case 'number':
        children.push(new Paragraph({ numbering: { reference: 'lw-number', level: 0, instance: numberInstance }, children: runs(b) }));
        break;
      default:
        children.push(new Paragraph({ children: runs(b) }));
    }
  }
  const doc = new Document({
    title,
    creator: 'Legal Workspace',
    styles: { default: { document: { run: { font: FONT } } } },
    numbering: {
      config: [
        {
          reference: 'lw-bullet',
          levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
        },
        {
          reference: 'lw-number',
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
        },
      ],
    },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}
