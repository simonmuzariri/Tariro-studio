// The site's facts, taken from the app's own definitions (build core and extensions first):
// the example projects by kit, and the boards. Writes src/data/examples.json and boards.json.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = resolve(fileURLToPath(import.meta.url), '..');
const { EXAMPLES } = await import(resolve(here, '../../extensions/dist/index.js'));
const { BOARDS } = await import(resolve(here, '../../core/dist/index.js'));
const examples = EXAMPLES.map((e) => ({ name: e.name, title: e.title, description: e.description, kit: e.kit ?? null, boards: e.boards }));
const boards = BOARDS.map((b) => ({ id: b.id, name: b.name, languages: b.languages, fqbn: b.fqbn ?? null }));
writeFileSync(resolve(here, '../src/data/examples.json'), JSON.stringify(examples, null, 2) + '\n');
writeFileSync(resolve(here, '../src/data/boards.json'), JSON.stringify(boards, null, 2) + '\n');
console.log(`${examples.length} examples, ${boards.length} boards`);
