// Merges the unit (Vitest) and e2e (Playwright + istanbul) coverage into one
// report, by line.
//
// The two runs instrument the code differently (V8 versus istanbul, on
// differently compiled code), so their statement maps don't line up, and
// istanbul's own merge drops or double-counts hits when combining them. Both
// report lcov against the original source lines, though, so this adds up the
// line hits of each file instead, and writes the combined report with one
// "statement" per line: coverage/combined/{index.html, lcov.info,
// coverage-summary.json}. Either input may be missing. Branches and functions
// aren't merged, so the combined report shows them as 0/0; the unit report
// (coverage/index.html) has them for unit-tested code.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import libCoverage from 'istanbul-lib-coverage';
import libReport from 'istanbul-lib-report';
import reports from 'istanbul-reports';

const INPUTS = ['coverage/lcov.info', 'coverage/e2e/lcov.info'];
const OUTPUT = 'coverage/combined';

/** Adds each lcov file's line hits to `hits` (absolute path → line → hits). */
function addLcov(file, hits) {
  if (!existsSync(file)) return;
  let lines = null;
  for (const record of readFileSync(file, 'utf8').split('\n')) {
    if (record.startsWith('SF:')) {
      const path = resolve(record.slice(3).trim());
      lines = hits.get(path) ?? new Map();
      hits.set(path, lines);
    }
    else if (record.startsWith('DA:') && lines) {
      const [line, count] = record.slice(3).split(',').map(Number);
      lines.set(line, (lines.get(line) ?? 0) + count);
    }
    else if (record.startsWith('end_of_record')) {
      lines = null;
    }
  }
}

/** One istanbul file coverage per source file, with a statement per line. */
function fileCoverage(path, lines) {
  const source = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  const data = { path, statementMap: {}, s: {}, fnMap: {}, f: {}, branchMap: {}, b: {} };
  [...lines.keys()].sort((a, b) => a - b).forEach((line, i) => {
    const end = source[line - 1]?.length ?? 0;
    data.statementMap[i] = { start: { line, column: 0 }, end: { line, column: end } };
    data.s[i] = lines.get(line);
  });
  return data;
}

const hits = new Map();
for (const input of INPUTS) addLcov(input, hits);

const coverageMap = libCoverage.createCoverageMap({});
for (const [path, lines] of hits) coverageMap.addFileCoverage(fileCoverage(path, lines));

const context = libReport.createContext({ dir: OUTPUT, coverageMap, defaultSummarizer: 'nested' });
for (const report of ['html', 'lcovonly', 'json-summary']) {
  reports.create(report).execute(context);
}
