import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

test('import appends a reviewed draft, updates the bundle and rejects duplicates without modifying the dataset', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'security-letter-build-'));
  try {
    for (const name of ['data', 'dist', 'scripts', 'lib']) await mkdir(join(directory, name));
    for (const file of ['data/cards.json', 'dist/cards.js', 'scripts/build-cards.mjs', 'lib/cards.mjs']) {
      await copyFile(new URL('../' + file, import.meta.url), join(directory, file));
    }
    const original = JSON.parse(await readFile(join(directory, 'data/cards.json'), 'utf8'));
    const card = structuredClone(original.cards[0]);
    card.id = 'access-reviewed-import';
    await writeFile(join(directory, 'draft.json'), JSON.stringify({ version: 1, cards: [card] }));
    const run = (...args) => execFileSync(process.execPath, ['scripts/build-cards.mjs', ...args], { cwd: directory, encoding: 'utf8', stdio: 'pipe' });
    assert.match(run('--import', 'draft.json'), /Готово/);
    assert.match(run('--check'), /актуален/);
    const saved = await readFile(join(directory, 'data/cards.json'), 'utf8');
    assert.equal(JSON.parse(saved).cards.length, original.cards.length + 1);
    assert.throws(() => run('--import', 'draft.json'), (error) => {
      assert.match(error.stderr, /повторяющийся id/);
      return true;
    });
    assert.equal(await readFile(join(directory, 'data/cards.json'), 'utf8'), saved);
    await writeFile(join(directory, 'dist/cards.js'), '// stale bundle');
    assert.throws(() => run('--check'), (error) => {
      assert.match(error.stderr, /устарел/);
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
