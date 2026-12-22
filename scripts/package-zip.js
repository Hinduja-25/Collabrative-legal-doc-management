// npm run package — builds the submission ZIP from the committed source.
//
// Uses `git archive`, so only files tracked by git go in: no node_modules,
// .env, encrypted storage, test storage or build output (all git-ignored).
// Then lists the ZIP and refuses to finish if anything forbidden slipped in.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-zip');
const out = path.join(outDir, 'legal-workspace-source.zip');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const dirty = git('status', '--porcelain').trim();
if (dirty) {
  console.warn('Warning: uncommitted changes are NOT included in the ZIP (it packs the last commit):');
  console.warn(dirty.split('\n').map((l) => `  ${l}`).join('\n'));
}

fs.mkdirSync(outDir, { recursive: true });
git('archive', '--format=zip', '--prefix=legal-workspace/', '-o', out, 'HEAD');

// Check the contents.
const files = git('ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n');
const forbidden = files.filter((f) =>
  /(^|\/)node_modules\//.test(f) ||
  /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith('.env.example') ||
  /^server\/storage(-test)?\//.test(f) ||
  /(^|\/)dist\//.test(f));
if (forbidden.length) {
  fs.rmSync(out);
  console.error('Refusing to package: these files must not be shipped:\n' + forbidden.join('\n'));
  process.exit(1);
}
for (const must of ['README.md', '.env.example', 'package.json', 'package-lock.json', 'sample_data/seed_data.json', 'sample_data/ai_cases.json', 'server/db/migrations', 'server/tests']) {
  if (!files.some((f) => f === must || f.startsWith(`${must}/`))) {
    console.error(`Missing from the ZIP: ${must}`);
    process.exit(1);
  }
}
const size = fs.statSync(out).size;
console.log(`Wrote ${path.relative(root, out)} (${(size / 1024 / 1024).toFixed(2)} MB, ${files.length} files from commit ${git('rev-parse', '--short', 'HEAD').trim()})`);
