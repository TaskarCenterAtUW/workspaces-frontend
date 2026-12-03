// Prints a per-file coverage table (coverage.py / pytest-cov style) from the
// combined unit+e2e report. Writes an aligned text table to stdout (visible in
// the CI step log) and a markdown table to the GitHub run summary when
// GITHUB_STEP_SUMMARY is set. Cover is line coverage (the unit and e2e runs are
// merged by line; see merge-coverage.mjs), rounded to whole percent;
// Miss = lines - covered.
import { readFileSync, appendFileSync } from 'node:fs';
import { relative } from 'node:path';

const SUMMARY = 'coverage/combined/coverage-summary.json';

const data = JSON.parse(readFileSync(SUMMARY, 'utf8'));
const cwd = process.cwd();

const toRow = (name, s) => ({
  name,
  lines: s.total,
  miss: s.total - s.covered,
  cover: Math.round(s.pct)
});

const files = Object.entries(data)
  .filter(([k]) => k !== 'total')
  .map(([abs, m]) => toRow(relative(cwd, abs), m.lines))
  .sort((a, b) => a.name.localeCompare(b.name));

const totalRow = toRow('TOTAL', data.total.lines);

// --- aligned text table for the step log ---
const all = [{ name: 'Name', lines: 'Lines', miss: 'Miss', cover: 'Cover' }, ...files, totalRow];
const w = key => Math.max(...all.map(r => String(r[key]).length + (key === 'cover' && r.cover !== 'Cover' ? 1 : 0)));
const nameW = w('name');
const cols = { lines: w('lines'), miss: w('miss'), cover: w('cover') };
const pct = v => (typeof v === 'number' ? `${v}%` : v);
const line = r =>
  `${String(r.name).padEnd(nameW)}  ${String(r.lines).padStart(cols.lines)}  ${String(r.miss).padStart(cols.miss)}  ${pct(r.cover).padStart(cols.cover)}`;

console.log(`Test coverage — ${totalRow.cover}%`);
console.log(line({ name: 'Name', lines: 'Lines', miss: 'Miss', cover: 'Cover' }));
for (const r of files) console.log(line(r));
console.log(line(totalRow));

// --- markdown table for the GitHub run summary ---
if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [
    `## Test coverage — ${totalRow.cover}%`,
    '',
    '| Name | Lines | Miss | Cover |',
    '| --- | ---: | ---: | ---: |',
    ...files.map(r => `| ${r.name} | ${r.lines} | ${r.miss} | ${r.cover}% |`),
    `| **TOTAL** | ${totalRow.lines} | ${totalRow.miss} | ${totalRow.cover}% |`,
    ''
  ].join('\n');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
}

// Fail the step when total line coverage drops below the floor. Raise the
// floor as coverage rises, keeping about two points of headroom for run-to-run
// variation: whether headless Chrome renders a WebGL map (the project wizard's
// moves 72 lines) shifts the total by most of a point, and a flaky e2e test
// that passes on retry can shift it too.
const FLOOR = 62;
if (data.total.lines.pct < FLOOR) {
  console.error(`Line coverage ${data.total.lines.pct}% is below the ${FLOOR}% floor.`);
  process.exitCode = 1;
}
