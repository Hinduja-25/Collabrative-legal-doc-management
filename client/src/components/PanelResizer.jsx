// The handle between the draft and the panel on its left or right. Drag it, or
// use the arrow keys, to change the panel's width; double-click for the normal
// size. The width is remembered in this browser.
import { useLayoutEffect, useRef, useState } from 'react';

const MIN = 320;
const DRAFT_MIN = 400; // the draft always keeps this much, also in styles.css
const PANELS = {
  sources: { label: 'Sources width', key: 'lw.doc.sourcesWidth', cssVar: '--sources-width', selector: '.sources-col' },
  side: { label: 'Side panel width', key: 'lw.doc.panelWidth', cssVar: '--panel-width', selector: '.side-col' },
};
const widthOf = (el) => Math.round(el.getBoundingClientRect().width);

export default function PanelResizer({ panel }) {
  const { label, key, cssVar, selector } = PANELS[panel];
  const onLeft = panel === 'sources';
  const ref = useRef(null);
  const [now, setNow] = useState(MIN);
  const row = () => ref.current.parentElement;
  const el = () => row().querySelector(selector);
  const width = () => widthOf(el());
  const max = () => Math.max(MIN, width() + widthOf(row().querySelector('.editor-col')) - DRAFT_MIN);
  // Written straight to the page, so dragging does not redraw the editor.
  const resize = (px) => row().style.setProperty(cssVar, `${Math.min(max(), Math.max(MIN, Math.round(px)))}px`);
  // Hold the panels at the size they are shown, so only this one changes.
  const hold = () => {
    Object.values(PANELS).forEach((p) => {
      const other = row().querySelector(p.selector);
      if (other && !other.hidden) row().style.setProperty(p.cssVar, `${widthOf(other)}px`);
    });
  };
  const save = () => { localStorage.setItem(key, width()); setNow(width()); };
  const reset = () => { row().style.removeProperty(cssVar); localStorage.removeItem(key); setNow(width()); };
  useLayoutEffect(() => {
    const saved = Number(localStorage.getItem(key));
    if (saved) row().style.setProperty(cssVar, `${saved}px`);
    setNow(width());
  }, []);
  return (
    <div
      ref={ref}
      className="panel-resizer"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={now}
      aria-valuemin={MIN}
      aria-valuetext={`${now} pixels wide`}
      title="Drag to make the panel wider or narrower. Double-click for the normal size."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // keeps the selection in the draft
        hold();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const box = el().getBoundingClientRect();
        resize(onLeft ? e.clientX - box.left : box.right - e.clientX);
      }}
      onLostPointerCapture={save}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -40, ArrowRight: 40 }[e.key];
        if (!step) return;
        e.preventDefault();
        hold();
        resize(width() + (onLeft ? step : -step));
        save();
      }}
    />
  );
}
