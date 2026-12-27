// Read-only rendering of the block model (title, headings, lists, bold, italic).
export function Runs({ runs }) {
  return (runs || []).map((r, i) => {
    let node = r.text;
    if (r.italic) node = <em>{node}</em>;
    if (r.bold) node = <strong>{node}</strong>;
    return <span key={i}>{node}</span>;
  });
}

export default function BlocksView({ content, renderExtra }) {
  const blocks = content?.blocks || [];
  const out = [];
  let list = null;
  const flush = () => {
    if (list) {
      const Tag = list.type === 'number' ? 'ol' : 'ul';
      out.push(<Tag key={`l${out.length}`}>{list.items}</Tag>);
      list = null;
    }
  };
  blocks.forEach((b) => {
    const extra = renderExtra?.(b);
    if (b.type === 'bullet' || b.type === 'number') {
      if (!list || list.type !== b.type) {
        flush();
        list = { type: b.type, items: [] };
      }
      list.items.push(<li key={b.blockId} data-block-id={b.blockId}><Runs runs={b.runs} />{extra}</li>);
      return;
    }
    flush();
    if (b.type === 'title') out.push(<h1 key={b.blockId} className="doc-title" data-block-id={b.blockId}><Runs runs={b.runs} />{extra}</h1>);
    else if (b.type === 'heading') {
      const H = `h${Math.min((b.level || 2) + 0, 6)}`;
      out.push(<H key={b.blockId} data-block-id={b.blockId}><Runs runs={b.runs} />{extra}</H>);
    } else out.push(<p key={b.blockId} data-block-id={b.blockId}><Runs runs={b.runs} />{extra}</p>);
  });
  flush();
  return <>{out}</>;
}
