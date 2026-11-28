// Converte um .md de perguntas (## N. Pergunta / **Resposta:** / **Alternativas:** a · b · c / **ID:**)
// num deck JSON do jogo. Uso: node scripts/import-deck.mjs <arquivo.md> <saida.json> "<nome do deck>"
// A resposta certa vem primeiro no .md; as alternativas são embaralhadas com uma semente fixa
// (o ID da pergunta), então o resultado é sempre o mesmo e o gabarito não fica sempre na letra A.
import { readFile, writeFile } from 'node:fs/promises';

const [source, target, name] = process.argv.slice(2);
if (!source || !target || !name) throw new Error('Uso: node scripts/import-deck.mjs <arquivo.md> <saida.json> "<nome do deck>"');

function seeded(text) {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return () => {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    return ((hash ^= hash >>> 16) >>> 0) / 4294967296;
  };
}

const text = (await readFile(source, 'utf8')).replace(/\r/g, '');
const blocks = text.split(/^## /m).slice(1);
const questions = [];
const skipped = [];
for (const block of blocks) {
  const prompt = block.split('\n')[0].replace(/^\d+\.\s*/, '').trim();
  const field = label => block.match(new RegExp(String.raw`\*\*` + label + String.raw`:\*\*\s*(.+)`))?.[1].trim();
  const answer = field('Resposta');
  const others = (field('Alternativas') || '').split(' · ').map(value => value.trim()).filter(Boolean);
  const id = field('ID') || prompt;
  const options = [answer, ...others];
  const valid = prompt && prompt.length <= 180 && answer && options.length >= 2 && options.length <= 4
    && options.every(option => option && option.length <= 95) && new Set(options).size === options.length;
  if (!valid) {
    skipped.push(id + ': ' + prompt.slice(0, 60));
    continue;
  }
  const random = seeded(id);
  const order = options.map((option, index) => ({ option, index, key: random() })).sort((a, b) => a.key - b.key);
  questions.push({ ref: id, prompt, options: order.map(item => item.option), correct: order.findIndex(item => item.index === 0) });
}
await writeFile(target, JSON.stringify({ name, questions }) + '\n');
console.log(questions.length + ' perguntas importadas, ' + skipped.length + ' ignoradas');
for (const line of skipped) console.log('  ignorada: ' + line);
