// 使用手册二级标题与权限归类表一致性检查（modules/system/server/manual-readers.ts）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chapterReaders } from '../server/manual-readers.js';
import { readUserManual } from '../server/user-manual.js';

test('手册每个二级标题都在“谁看哪章”的表里（modules/system/server/manual-readers.ts），表里也没有手册里没有的章', () => {
  const titles = readUserManual().sections.map((s) => s.title);
  assert.deepEqual(
    titles.filter((t) => !chapterReaders.has(t)),
    [],
    '这几章没归类，谁都看不到：在 chapterReaders 里补上给谁看',
  );
  assert.deepEqual(
    [...chapterReaders.keys()].filter((t) => !titles.includes(t)),
    [],
    '表里这几章手册里没有：手册改了标题或删了章，表跟着改',
  );
});
