import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { renderBundle, validateData } from '../lib/cards.mjs';

const source = fileURLToPath(new URL('../data/cards.json', import.meta.url));
const destination = fileURLToPath(new URL('../dist/cards.js', import.meta.url));

try {
  const { values } = parseArgs({ options: {
    check: { type: 'boolean' }, import: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node scripts/build-cards.mjs [--check | --import path/to/reviewed-draft.json]');
  } else {
    if (values.check && values.import) throw new Error('--check и --import нельзя использовать вместе');
    let data = validateData(JSON.parse(await readFile(source, 'utf8')));
    if (values.import) {
      const draft = validateData(JSON.parse(await readFile(resolve(values.import), 'utf8')));
      data = validateData({ version: 1, cards: [...data.cards, ...draft.cards] });
    }
    const bundle = renderBundle(data);
    if (values.check) {
      if (await readFile(destination, 'utf8') !== bundle) {
        throw new Error('dist/cards.js устарел: запустите node scripts/build-cards.mjs');
      }
      console.log(`Проверено ${data.cards.length} карточек; браузерный набор актуален.`);
    } else {
      if (values.import) await writeFile(source, `${JSON.stringify(data, null, 2)}\n`);
      await writeFile(destination, bundle);
      console.log(`Готово: ${data.cards.length} карточек в dist/cards.js.`);
    }
  }
} catch (error) {
  console.error(`Ошибка: ${error.message}`);
  process.exitCode = 1;
}
