import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequest, generateCards } from '../scripts/generate-cards.mjs';

const source = JSON.parse(await readFile(new URL('../data/cards.json', import.meta.url), 'utf8'));
const options = { key: 'test-key-not-a-secret', topic: 'access', count: 4, model: 'openai/gpt-oss-120b' };
const fixture = { version: 1, cards: source.cards.filter((card) => card.topic === 'access').slice(0, 4) };
const respond = (data, finish = 'stop') => async () => new Response(JSON.stringify({
  choices: [{ finish_reason: finish, message: { content: JSON.stringify(data) } }],
}), { status: 200 });

test('generator requests a strict schema and validates a completed draft without live API calls', async () => {
  let request;
  const result = await generateCards({ ...options, request: async (url, init) => {
    request = { url, ...init };
    return respond(fixture)();
  } });
  assert.deepEqual(result, fixture);
  assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer test-key-not-a-secret');
  assert.equal(JSON.parse(request.body).response_format.json_schema.strict, true);
  assert.equal(JSON.parse(request.body).model, options.model);
});

test('generator requires a key, a known topic and a bounded batch size', async () => {
  await assert.rejects(generateCards({ ...options, key: '' }), /GROQ_API_KEY/);
  assert.throws(() => createRequest({ ...options, count: 1 }), /--count/);
  assert.throws(() => createRequest({ ...options, topic: 'unknown' }), /Неизвестная тема/);
});

test('generator reports rate limits without leaking upstream response bodies', async () => {
  await assert.rejects(generateCards({ ...options, request: async () => new Response('sensitive upstream data', { status: 429 }) }), /исчерпан лимит/);
  await assert.rejects(generateCards({ ...options, request: async () => new Response('sensitive upstream data', { status: 500 }) }), /^Error: Groq вернул HTTP 500\./);
});

test('generator refuses truncated responses rather than accepting incomplete educational content', async () => {
  await assert.rejects(generateCards({ ...options, request: respond(fixture, 'length') }), /завершённый набор/);
});

test('generator rejects the wrong requested topic or count', async () => {
  await assert.rejects(generateCards({ ...options, count: 3, request: respond(fixture) }), /теме или количеству/);
  await assert.rejects(generateCards({ ...options, topic: 'payments', request: respond(fixture) }), /теме или количеству/);
});

test('generator checks that the draft includes exactly one ordinary letter', async () => {
  const data = structuredClone(fixture);
  data.cards[3] = structuredClone(data.cards[0]);
  data.cards[3].id = 'access-new-draft';
  await assert.rejects(generateCards({ ...options, request: respond(data) }), /ровно одна карточка/);
});
