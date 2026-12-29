// A fine-line front view of the Supreme Court of India: the great dome over a pillared
// porch, with arcaded wings on both sides. Decoration only, in the current text colour.
const range = (n) => Array.from({ length: n }, (_, i) => i);

// A row of arches between slim pillars.
function Arcade({ x, y, width, height, bays }) {
  const w = width / bays;
  const r = w / 2 - 3;
  return range(bays).map((i) => {
    const l = x + i * w + 3;
    return <path key={i} d={`M${l} ${y + height}V${y + r + 5}a${r} ${r} 0 0 1 ${2 * r} 0V${y + height}`} />;
  });
}

// A small domed pavilion on the roof.
function Chhatri({ x, y, s = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-15 0h30M-12 0v-16M-4 0v-16M4 0v-16M12 0v-16M-17-16h34M-13-16c-2-13 6-20 13-22 7 2 15 9 13 22M0-38v-9" />
      <circle cx="0" cy="-40" r="1.500" />
    </g>
  );
}

// One wing, drawn for the left side and mirrored for the right.
function Wing() {
  return (
    <>
      <path d="M44 372V262h206M36 262h214M40 254h210M44 254v-10h206" />
      <g strokeWidth="0.700">{range(33).map((i) => <path key={i} d={`M${49 + i * 6} 244v10`} />)}</g>
      <Arcade x={100} y={274} width={150} height={40} bays={7} />
      <path d="M44 318h206M44 323h206" />
      <Arcade x={100} y={328} width={150} height={44} bays={7} />
      <path d="M100 262v110M94 262v110" />
      <path d="M58 372v-34a11 11 0 0 1 22 0v34M60 312v-22a9 9 0 0 1 18 0v22z" />
      <Chhatri x={69} y={244} s={1.150} />
    </>
  );
}

export default function CourtDrawing() {
  return (
    <svg className="court-drawing" viewBox="0 0 720 430" fill="none" stroke="currentColor" strokeWidth="1.100" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <Wing />
      <g transform="matrix(-1 0 0 1 720 0)"><Wing /></g>

      {/* the great dome on its drum */}
      <path d="M360 62V14M360 16c9-4 15 4 25 0v14c-10 4-16-4-25 0" />
      <path d="M352 66c2-6 14-6 16 0M349 72c3-6 19-6 22 0M346 78h28" />
      <path d="M293 158c-9-46 25-76 67-81 42 5 76 35 67 81" />
      <g strokeWidth="0.700">
        <path d="M360 77v81M338 82c-20 18-26 46-25 76M382 82c20 18 26 46 25 76M348 79c-10 22-13 50-12 79M372 79c10 22 13 50 12 79" />
      </g>
      <path d="M286 158h148M289 164h142M293 164v34M427 164v34" />
      <Arcade x={296} y={169} width={128} height={29} bays={8} />
      <path d="M282 198h156M278 204h164" />

      {/* the pillared porch */}
      <path d="M250 372V222h220v150M242 222h236M246 214h228M250 214v-10h220v10" />
      <g strokeWidth="0.700">{range(35).map((i) => <path key={i} d={`M${256 + i * 6.120} 204v10`} />)}</g>
      <path d="M250 236h220M250 241h220" />
      <Chhatri x={262} y={204} s={0.800} />
      <Chhatri x={458} y={204} s={0.800} />
      {range(8).map((i) => {
        const x = 264 + i * 27.430;
        return <path key={i} d={`M${x - 6} 246h12M${x - 4} 250h8M${x - 3.500} 250v114M${x + 3.500} 250v114M${x - 5} 364h10M${x - 7} 368h14`} />;
      })}
      <g strokeWidth="0.700">
        {range(7).map((i) => {
          const x = 277.700 + i * 27.430;
          return <path key={i} d={`M${x - 7} 368v-62a7 8 0 0 1 14 0v62M${x - 6} 288v-26h12v26z`} />;
        })}
      </g>

      {/* the steps and the lawn */}
      <path d="M28 372h664M238 378h244M230 385h260M221 393h278M211 402h298" />
      <g strokeWidth="0.700">
        <path d="M8 402h190M522 402h190M40 410h140M540 410h140M90 418h70M560 418h70" />
        <path d="M18 372c-8-12-6-30 6-34 0-14 14-16 18-6M702 372c8-12 6-30-6-34 0-14-14-16-18-6" />
      </g>
    </svg>
  );
}
