import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DATA_SCHEMA, NONE_TEXT, TOPICS, validateData } from '../lib/cards.mjs';

export function createRequest({ topic, count, model }) {
  const selected = TOPICS.find(({ id }) => id === topic);
  if (!selected) throw new Error(`Неизвестная тема. Выберите: ${TOPICS.map(({ id }) => id).join(', ')}`);
  if (!Number.isInteger(count) || count < 2 || count > 6) throw new Error('--count должен быть целым числом от 2 до 6');
  return {
    model,
    messages: [
      { role: 'system', content: [
        'Ты создаёшь вымышленные карточки для автономного учебного тренажёра распознавания фишинга на русском языке.',
        'Только защитное обучение: не создавай рабочие фишинговые страницы, инструменты рассылки или код вложений.',
        'Все имена и организации вымышленные. Все email и URL используй только с доменами .example и .invalid; URL только HTTPS.',
        'В body не вставляй HTML и URL: ссылки указывай отдельно в links. В attachments указывай только вымышленные имена файлов.',
        'context — факты, заранее и независимо известные сотруднику: адрес в справочнике, договорённость в чате, процедура компании.',
        'body — только письмо отправителя. Не смешивай подтверждённые факты с обещаниями автора письма.',
        'Не называй письмо подозрительным в теме, контексте или тексте. Не подсказывай правильные ответы явно.',
        'У каждой карточки от 3 до 6 вариантов, включая один с id none и точным текстом: ' + NONE_TEXT + '.',
        'У phishing верны от 1 до 3 конкретных признаков, none неверен. У legitimate верен только none.',
        'Избегай неоднозначных ответов: «есть ссылка», «внешний адрес» или «есть вложение» сами по себе не доказывают опасность.',
        'Знакомый адрес и HTTPS не гарантируют подлинность. Обычное письмо оценивай только по показанным деталям.',
        'Каждый вариант содержит короткое обоснование. advice объясняет безопасный следующий шаг через независимый канал.',
        'ID карточек и вариантов: латинские строчные буквы, цифры и дефисы; делай ID карточек уникальными.',
      ].join('\n') },
      { role: 'user', content: `Создай ${count} разных карточек по теме «${selected.title}» (${selected.description}), topic=${topic}. Одна карточка legitimate, остальные phishing. Смешай уровни basic, medium, advanced. Верни version=1 и cards строго по JSON-схеме.` },
    ],
    response_format: { type: 'json_schema', json_schema: {
      name: 'security_letter_cards', strict: true, schema: DATA_SCHEMA,
    } },
    max_completion_tokens: 7000,
    temperature: 0.7,
  };
}

export async function generateCards({ key, topic, count, model, request = fetch }) {
  if (!key) throw new Error('Задайте GROQ_API_KEY в окружении. Не добавляйте ключ в файлы проекта.');
  const payload = createRequest({ topic, count, model });
  const response = await request('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    if (response.status === 429) throw new Error('Groq: исчерпан лимит. Повторите позже или уменьшите --count.');
    if (response.status === 401 || response.status === 403) throw new Error('Groq: проверьте API-ключ и доступ к модели.');
    // Do not echo the upstream response: it may contain request details or sensitive data.
    throw new Error(`Groq вернул HTTP ${response.status}. Проверьте доступность модели и параметры в документации.`);
  }
  const result = await response.json();
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== 'stop' || !choice.message?.content || choice.message.refusal) {
    throw new Error('Модель не вернула завершённый набор карточек. Попробуйте уменьшить --count.');
  }
  let data;
  try { data = JSON.parse(choice.message.content); } catch { throw new Error('Модель вернула некорректный JSON.'); }
  validateData(data);
  if (data.cards.length !== count || data.cards.some((card) => card.topic !== topic)) {
    throw new Error('Ответ не соответствует запрошенной теме или количеству карточек.');
  }
  if (data.cards.filter((card) => card.kind === 'legitimate').length !== 1) {
    throw new Error('В наборе должна быть ровно одна карточка без явных подозрительных признаков.');
  }
  return data;
}

async function main() {
  const { values } = parseArgs({ options: {
    topic: { type: 'string', default: 'access' }, count: { type: 'string', default: '4' },
    output: { type: 'string', default: 'data/generated-cards.draft.json' },
    help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('GROQ_API_KEY=… node scripts/generate-cards.mjs --topic access --count 4 --output data/generated-cards.draft.json');
    console.log(`Темы: ${TOPICS.map(({ id }) => id).join(', ')}. Модель: GROQ_MODEL или openai/gpt-oss-120b.`);
    return;
  }
  const output = resolve(values.output);
  const data = await generateCards({ key: process.env.GROQ_API_KEY, topic: values.topic,
    count: Number(values.count), model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b' });
  // A draft never overwrites existing files and is never added to the exercise automatically.
  await writeFile(output, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  console.log(`Черновик из ${data.cards.length} карточек сохранён: ${output}`);
  console.log('Проверьте содержание вручную. После проверки: node scripts/build-cards.mjs --import <путь-к-черновику>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    const message = error.name === 'TimeoutError' ? 'Groq не ответил за 120 секунд.'
      : error.code === 'EEXIST' ? 'Файл уже существует. Укажите другой --output.'
        : error instanceof TypeError ? 'Не удалось выполнить запрос к Groq. Проверьте соединение.' : error.message;
    console.error(`Ошибка: ${message}`);
    process.exitCode = 1;
  });
}
