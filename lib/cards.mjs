export const TOPICS = [
  { id: 'access', title: 'Доступ и пароли', description: 'Пароли, коды и подтверждение входа' },
  { id: 'payments', title: 'Деньги и реквизиты', description: 'Счета, платежи и изменения реквизитов' },
  { id: 'links', title: 'Ссылки и сайты', description: 'Подмена адресов, кнопки и QR-коды' },
  { id: 'attachments', title: 'Файлы и вложения', description: 'Документы, архивы и запуск программ' },
  { id: 'identity', title: 'Подмена и давление', description: 'Поручения от имени коллег и руководителей' },
  { id: 'collaboration', title: 'Рабочие сервисы', description: 'Общие документы, данные и разрешения' },
];

export const DIFFICULTIES = { basic: 'Базовая', medium: 'Средняя', advanced: 'Сложная' };
export const NONE_TEXT = 'Явных подозрительных признаков нет';

const object = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const string = { type: 'string' };
const personSchema = object({ name: string, address: string });

export const CARD_SCHEMA = object({
  id: string,
  topic: { type: 'string', enum: TOPICS.map(({ id }) => id) },
  difficulty: { type: 'string', enum: Object.keys(DIFFICULTIES) },
  kind: { type: 'string', enum: ['phishing', 'legitimate'] },
  subject: string,
  sender: personSchema,
  recipient: personSchema,
  context: string,
  body: string,
  links: { type: 'array', items: object({ text: string, url: string }) },
  attachments: { type: 'array', items: string },
  options: { type: 'array', items: object({
    id: string, text: string, correct: { type: 'boolean' }, explanation: string,
  }) },
  advice: string,
});

export const DATA_SCHEMA = object({
  version: { type: 'integer', enum: [1] },
  cards: { type: 'array', items: CARD_SCHEMA },
});

const isReservedHost = (host) => ['example.com', 'example.net', 'example.org'].some(
  (domain) => host === domain || host.endsWith(`.${domain}`),
) || ['example', 'invalid', 'test'].some((suffix) => host.endsWith(`.${suffix}`));

function fail(path, message) { throw new Error(`${path}: ${message}`); }

function validateShape(value, schema, path) {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'ожидается объект');
    for (const key of schema.required) {
      if (!Object.hasOwn(value, key)) fail(path, `нет поля ${key}`);
    }
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(schema.properties, key)) fail(path, `неизвестное поле ${key}`);
      validateShape(value[key], schema.properties[key], `${path}.${key}`);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) fail(path, 'ожидается массив');
    value.forEach((item, index) => validateShape(item, schema.items, `${path}[${index}]`));
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || !value.trim()) fail(path, 'ожидается непустая строка');
    if (value.length > 6000) fail(path, 'строка длиннее 6000 символов');
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
      fail(path, 'недопустимые управляющие символы');
    }
  } else if (schema.type === 'boolean' && typeof value !== 'boolean') {
    fail(path, 'ожидается boolean');
  } else if (schema.type === 'integer' && !Number.isInteger(value)) {
    fail(path, 'ожидается целое число');
  }
  if (schema.enum && !schema.enum.includes(value)) fail(path, 'неизвестное значение');
}

export function validateData(data) {
  validateShape(data, DATA_SCHEMA, 'data');
  if (!data.cards.length || data.cards.length > 500) fail('data.cards', 'должно быть от 1 до 500 карточек');
  const ids = new Set();
  for (const card of data.cards) {
    const path = `card ${card.id}`;
    if (!/^[a-z][a-z0-9-]{2,79}$/.test(card.id)) fail(path, 'некорректный id');
    if (ids.has(card.id)) fail(path, 'повторяющийся id');
    ids.add(card.id);
    for (const person of [card.sender, card.recipient]) {
      const parts = person.address.split('@');
      if (parts.length !== 2 || !/^[a-z0-9._+-]+$/i.test(parts[0]) || !isReservedHost(parts[1])) {
        fail(path, 'используйте вымышленные email на доменах .example, .invalid или .test');
      }
    }
    if (card.links.length > 4 || card.attachments.length > 4) fail(path, 'слишком много ссылок или вложений');
    for (const link of card.links) {
      let url;
      try { url = new URL(link.url); } catch { fail(path, 'некорректный URL'); }
      if (url.protocol !== 'https:' || !isReservedHost(url.hostname) || url.username || url.password || url.port) {
        fail(path, 'ссылки должны использовать HTTPS и вымышленные домены без учётных данных и порта');
      }
    }
    if (card.options.length < 3 || card.options.length > 6) fail(path, 'нужно от 3 до 6 вариантов');
    const optionIds = new Set();
    for (const option of card.options) {
      if (!/^[a-z][a-z0-9-]{1,39}$/.test(option.id) || optionIds.has(option.id)) {
        fail(path, 'некорректный или повторяющийся id варианта');
      }
      optionIds.add(option.id);
    }
    const none = card.options.find(({ id }) => id === 'none');
    if (!none || none.text !== NONE_TEXT) fail(path, 'нужен единый вариант «явных признаков нет»');
    const correct = card.options.filter((option) => option.correct);
    if (card.kind === 'legitimate' && (correct.length !== 1 || !none.correct)) {
      fail(path, 'в обычном письме верен только вариант none');
    }
    if (card.kind === 'phishing' && (!correct.length || none.correct)) {
      fail(path, 'в подозрительном письме должны быть конкретные признаки, а none — неверен');
    }
  }
  return data;
}

export function renderBundle(data) {
  validateData(data);
  // A classic script works under file:// too; it requires neither fetch nor a build at startup.
  return `// Generated by scripts/build-cards.mjs. Edit data/cards.json instead.\nwindow.SecurityLetterData = ${JSON.stringify({ ...data, topics: TOPICS, difficulties: DIFFICULTIES }, null, 2)};\n`;
}
