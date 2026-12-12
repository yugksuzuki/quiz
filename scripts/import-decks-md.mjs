// Converte decks em .md no formato "N. Pergunta / a) b) c) d)" (a certa marcada com **negrito**)
// em decks JSON do jogo (worker/decks/<id>.json), no mesmo formato do deck PERGUNTAS BÍBLICAS.
// Uso: node scripts/import-decks-md.mjs <pasta-com-os-md> [pasta-de-saída=worker/decks]
//
// O que o conversor corrige (e relata no fim):
//  - a resposta certa vem em MAIÚSCULAS no .md: volta à mesma caixa das outras alternativas,
//    senão a resposta apareceria só pela caixa alta;
//  - o gabarito quase sempre cai na mesma letra: as alternativas são embaralhadas com semente fixa
//    (o ID da pergunta), então o resultado é sempre o mesmo;
//  - alternativas repetidas (a cópia da certa) são removidas; perguntas sem alternativas ou sem
//    gabarito são puladas.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [folder, target = 'worker/decks'] = process.argv.slice(2);
if (!folder) throw new Error('Uso: node scripts/import-decks-md.mjs <pasta-com-os-md> [pasta-de-saída]');

// Perguntas que o administrador pediu para tirar (por título do deck e número no arquivo).
const removals = {
  'A igreja primitiva': [7], // resposta sem sentido ("O coxinho da porta Formosa")
  'Quem disse isso?': [88], // cortada no fim do arquivo, sem alternativas
};
// Títulos com erro de acento nos arquivos originais.
const fixes = { 'Objetos e simbolos': 'Objetos e símbolos' };
const slug = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Alternativas sem o trecho entre parênteses: ele só entregava a resposta ("Simão (o mágico)" vira "Simão").
const noParens = text => text.replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
const words = text => text.match(/[\p{L}\p{N}'’-]+/gu) || [];
const small = new Set(['a', 'as', 'o', 'os', 'e', 'de', 'da', 'das', 'do', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'ao', 'aos', 'com', 'por', 'para', 'que', 'um', 'uma']);

function seeded(text) {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return () => {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    return ((hash ^= hash >>> 16) >>> 0) / 4294967296;
  };
}

// 1) Lê os arquivos.
const files = (await readdir(folder)).filter(name => name.endsWith('.md')).sort();
const decks = [];
for (const file of files) {
  const text = (await readFile(join(folder, file), 'utf8')).replace(/\r/g, '');
  const header = text.match(/^#\s*(.+)$/m)?.[1] || file;
  const title = header.replace(/^Tema\s*\d+\s*:\s*/i, '').replace(/\(\s*\d+\s*[–-]\s*\d+\s*\)/, '').replace(/[—-]\s*Ref\..*$/i, '').trim();
  const bible = /Ref\.\s*(\w+)/i.exec(header)?.[1] || '';
  const tema = Number(/Tema\s*(\d+)/i.exec(header)?.[1]) || 0;
  const items = [];
  for (const block of text.split(/\n(?=[ \t]*\d+\.\s)/).slice(1)) {
    const lines = block.trimStart().split('\n');
    const number = Number(/^\s*(\d+)\./.exec(lines[0])[1]);
    const prompt = [];
    const options = [];
    for (const line of lines) {
      const option = /^\s*([a-d])\)\s*(.+?)\s*$/.exec(line);
      // **negrito** marca a certa; *itálico* (e qualquer asterisco solto) sai de todas, senão a certa se destacaria.
      if (option) options.push({ raw: option[2], right: /^\*\*.+\*\*$/.test(option[2]), text: noParens(option[2].replace(/^\*\*|\*\*$/g, '').replace(/^\*+|\*+$/g, '').trim()) });
      else if (!options.length) prompt.push(line.replace(/^\s*\d+\.\s*/, '').trim());
    }
    items.push({ number, prompt: prompt.join(' ').replace(/\s+/g, ' ').replace(/\*+/g, '').trim(), options });
  }
  decks.push({ file, tema, title, bible, items });
}

// 2) Vocabulário do conjunto: palavras que aparecem sempre com inicial maiúscula (nomes e lugares)
// ou em minúsculas (palavras comuns), vistas nas alternativas erradas e nos enunciados.
const lower = new Map();
const upper = new Map();
const note = text => words(text).forEach((word, index) => {
  if (index === 0 || word.length < 2) return;
  const key = word.toLocaleLowerCase('pt-BR');
  if (word === key) lower.set(key, (lower.get(key) || 0) + 1);
  else if (word[0] === word[0].toLocaleUpperCase('pt-BR') && word.slice(1) === key.slice(1)) upper.set(key, (upper.get(key) || 0) + 1);
});
for (const deck of decks) for (const item of deck.items) {
  note(item.prompt);
  for (const option of item.options) if (!option.right) note(option.text);
}

// Caixa da resposta certa: segue as alternativas vizinhas (começo em minúscula ou maiúscula,
// palavras do meio) e o vocabulário do conjunto para nomes próprios.
function fixCase(answer, siblings) {
  // "Gritando": quase tudo em maiúsculas (inclui casos com resto de minúsculas, como "SALTou").
  const letters = answer.match(/\p{L}/gu) || [];
  const capitals = letters.filter(letter => letter === letter.toLocaleUpperCase('pt-BR')).length;
  const shouting = letters.length > 1 && capitals / letters.length >= 0.6;
  if (!shouting) return answer;
  const lowerStart = siblings.length && siblings.filter(text => text[0] === text[0].toLocaleLowerCase('pt-BR') && /\p{L}/u.test(text[0])).length > siblings.length / 2;
  const multi = siblings.filter(text => words(text).length > 1);
  const siblingsLowerMid = multi.length > 0 && multi.every(text => words(text).slice(1).every(word => word === word.toLocaleLowerCase('pt-BR') || word[0] !== word[0].toLocaleLowerCase('pt-BR') && upper.has(word.toLocaleLowerCase('pt-BR'))));
  let position = -1;
  return answer.toLocaleLowerCase('pt-BR').replace(/[\p{L}\p{N}'’-]+/gu, word => {
    position++;
    const upperCount = upper.get(word) || 0;
    const lowerCount = lower.get(word) || 0;
    let capital;
    if (position === 0) capital = !lowerStart || upperCount > lowerCount;
    else if (small.has(word)) capital = false;
    else if (upperCount || lowerCount) capital = upperCount > lowerCount;
    else capital = words(answer).length <= 4 && !siblingsLowerMid;
    return capital ? word[0].toLocaleUpperCase('pt-BR') + word.slice(1) : word;
  });
}

// Nomes próprios que o vocabulário do conjunto não reconhece (só aparecem na resposta certa, que vinha em
// maiúsculas): voltam com inicial maiúscula. "sim" é palavra comum, então só vale na frase inteira.
const properNouns = new Set(['abede-nego', 'mesaque', 'apoliom', 'ebál', 'festo', 'tito', 'puá', 'síntique', 'zacarias', 'sião', 'tumim', 'gofer']);
const phrases = { 'deserto de sim': 'Deserto de Sim' };
const capital = word => word[0].toLocaleUpperCase('pt-BR') + word.slice(1);
const names = answer => phrases[answer.toLocaleLowerCase('pt-BR')]
  || answer.replace(/[\p{L}-]+/gu, word => properNouns.has(word) ? word.split('-').map(capital).join('-') : word);

// 3) Monta os decks no formato do jogo e relata.
const report = [];
for (const deck of decks) {
  const id = slug(fixes[deck.title] || deck.title);
  const questions = [];
  const skipped = [];
  for (const item of deck.items) {
    if ((removals[deck.title] || []).includes(item.number)) {
      skipped.push(item.number + ' (retirada a pedido)');
      continue;
    }
    const right = item.options.filter(option => option.right);
    if (item.options.length < 2 || right.length !== 1) {
      skipped.push(item.number + ' (' + (item.options.length < 2 ? 'sem alternativas, arquivo cortado' : right.length + ' respostas marcadas') + ')');
      continue;
    }
    const siblings = item.options.filter(option => !option.right).map(option => option.text);
    const answer = names(fixCase(right[0].text, siblings));
    // Alternativas na ordem do arquivo, sem repetidas (a cópia da certa, ou da errada, sai).
    const seen = new Set();
    const list = [];
    for (const option of item.options) {
      const text = option.right ? answer : option.text;
      const key = text.toLocaleLowerCase('pt-BR');
      if (seen.has(key)) {
        if (option.right) list.splice(list.findIndex(entry => entry.text.toLocaleLowerCase('pt-BR') === key), 1, { text, right: true });
        continue;
      }
      seen.add(key);
      list.push({ text, right: option.right });
    }
    // Embaralha com semente fixa (o ID da pergunta): o gabarito não fica sempre na mesma letra.
    const ref = 'q' + String(item.number).padStart(3, '0');
    const random = seeded(id + ':' + ref);
    for (let index = list.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [list[index], list[other]] = [list[other], list[index]];
    }
    questions.push({ ref, prompt: item.prompt, options: list.map(entry => entry.text), correct: list.findIndex(entry => entry.right) });
  }
  const name = (fixes[deck.title] || deck.title).toLocaleUpperCase('pt-BR') + (deck.bible ? ' (' + deck.bible + ')' : '');
  await writeFile(join(target, id + '.json'), JSON.stringify({ name, questions }));
  const positions = [0, 0, 0, 0];
  for (const question of questions) positions[question.correct]++;
  report.push({ id, name, tema: deck.tema, total: questions.length, skipped, positions });
}
for (const item of report) {
  console.log(item.id.padEnd(26), String(item.total).padStart(3), 'perguntas | gabarito A/B/C/D:', item.positions.join('/'), item.skipped.length ? '| puladas: ' + item.skipped.join(', ') : '');
}
console.log('Total:', report.reduce((sum, item) => sum + item.total, 0), 'perguntas em', report.length, 'decks →', target);
