import { readFile } from 'node:fs/promises';
import { parseXArchive } from '../src/parser.ts';

const [archivePath, ...extraArguments] = process.argv.slice(2);
if (!archivePath || extraArguments.length) {
  console.error('用法：npm run --silent verify:archive -- <JSON 文件路径>');
  process.exitCode = 1;
} else {
  try {
    const source = new TextDecoder().decode(await readFile(archivePath));
    const { bookmarks, summary } = parseXArchive(JSON.parse(source));
    console.log(JSON.stringify({
      parsed: summary.imported,
      uniqueIds: new Set(bookmarks.map(({ id }) => id)).size,
      skipped: summary.skipped,
      fatalErrors: 0,
    }));
  } catch {
    console.error('无法校验文件。请确认文件可读取，且为 xarchive 版本 2 或 3 的 JSON。');
    console.log(JSON.stringify({ parsed: 0, uniqueIds: 0, skipped: 0, fatalErrors: 1 }));
    process.exitCode = 1;
  }
}
