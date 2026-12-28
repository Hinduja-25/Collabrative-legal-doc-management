// Two wordings compared word by word: removed words struck out, new words
// marked. newOnly leaves the removed words out, to read the new wording as it is.
import { useMemo } from 'react';

export default function WordDiff({ a, b, newOnly = false }) {
  const parts = useMemo(() => {
    const x = a.split(/(\s+)/);
    const y = b.split(/(\s+)/);
    const dp = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      // removed words first, then the words that replace them
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push(['=', x[i]]); i++; j++; } else if (i < x.length && (j >= y.length || dp[i + 1][j] >= dp[i][j + 1])) { out.push(['-', x[i]]); i++; } else { out.push(['+', y[j]]); j++; }
    }
    return out;
  }, [a, b]);
  return <span>{parts.map(([op, t], k) => (op === '=' ? <span key={k}>{t}</span> : op === '+' ? <ins key={k}>{t}</ins> : newOnly ? null : <del key={k}>{t}</del>))}</span>;
}
