// A whole document as a page, with every change marked in its place.
// items: [{ key, block, removed, tag: [badge colour, words] or null, content }]
export default function MarkedSheet({ items }) {
  let count = 0;
  return (
    <div className="revision-view marked-sheet">
      {items.map(({ key, block, removed, tag, content }) => {
        const type = block?.type;
        // numbered as in the document: a removed item has no number
        count = type !== 'number' ? 0 : removed ? count : count + 1;
        const mark = type === 'bullet' ? '•' : type === 'number' && !removed ? `${count}.` : null;
        const Tag = type === 'title' ? 'h1' : type === 'heading' ? `h${Math.min(block.level || 2, 6)}` : 'div';
        const names = [Tag === 'div' && 'text', tag && 'is-change', type === 'title' && 'doc-title', mark && 'item'].filter(Boolean).join(' ');
        return (
          <Tag key={key} className={names || undefined}>
            {tag && <span className={`marked-tag badge ${tag[0]}`}>{tag[1]}</span>}
            {mark && <span className="item-mark">{mark}</span>}
            {content}
          </Tag>
        );
      })}
    </div>
  );
}

export function ViewSwitch({ whole, onChange }) {
  return (
    <div className="seg" role="group" aria-label="What to show">
      <button type="button" className={`seg-btn${whole ? '' : ' active'}`} aria-pressed={!whole} onClick={() => onChange(false)}>Only the changes</button>
      <button type="button" className={`seg-btn${whole ? ' active' : ''}`} aria-pressed={whole} onClick={() => onChange(true)}>Whole document</button>
    </div>
  );
}
