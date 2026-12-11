import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

function verify(source: string) {
  const folder = mkdtempSync(join(tmpdir(), 'radar-verify-'));
  try {
    const archivePath = join(folder, 'private bookmarks.json');
    writeFileSync(archivePath, source);
    return spawnSync(process.execPath, ['scripts/verify-archive.mjs', archivePath], { encoding: 'utf8' });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

it.each([2, 3])('reports only the counts from a schema %s archive', (schemaVersion) => {
  const result = verify('\uFEFF' + JSON.stringify({
    export_metadata: { tool: 'xarchive', schema_version: schemaVersion, user_id: '1234567890' },
    bookmarks: [
      { tweet_id: '2345678901', full_text: 'Synthetic private bookmark' },
      { tweet_id: '2345678901' },
      { tweet_id: 'invalid' },
    ],
  }));

  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  expect(JSON.parse(result.stdout)).toEqual({ parsed: 2, uniqueIds: 1, skipped: 1, fatalErrors: 0 });
});

it.each([
  '{"full_text":"Synthetic private bookmark"',
  '{"export_metadata":{"schema_version":4},"bookmarks":[{"full_text":"Synthetic private bookmark"}]}',
])('handles a fatal input error without disclosing the input', (source) => {
  const result = verify(source);

  expect(result.status).toBe(1);
  expect(result.stderr).toBe('无法校验文件。请确认文件可读取，且为 xarchive 版本 2 或 3 的 JSON。\n');
  expect(JSON.parse(result.stdout)).toEqual({ parsed: 0, uniqueIds: 0, skipped: 0, fatalErrors: 1 });
});
