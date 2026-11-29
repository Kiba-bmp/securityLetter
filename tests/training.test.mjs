import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { TOPICS, validateData, renderBundle } from '../lib/cards.mjs';

const source = JSON.parse(await readFile(new URL('../data/cards.json', import.meta.url), 'utf8'));
const context = vm.createContext({});
vm.runInContext(await readFile(new URL('../dist/training.js', import.meta.url), 'utf8'), context);
const { grade, shuffle, selectCards, summarize } = context.SecurityLetterTraining;
const plain = (value) => JSON.parse(JSON.stringify(value));
const clone = () => structuredClone(source);

test('the training set covers all six topics and includes ordinary correspondence', () => {
  assert.equal(validateData(source), source);
  assert.ok(source.cards.length >= 24);
  assert.ok(source.cards.filter((card) => card.kind === 'legitimate').length >= 6);
  for (const topic of TOPICS) {
    const cards = source.cards.filter((card) => card.topic === topic.id);
    assert.ok(cards.length >= 4);
    assert.ok(cards.some((card) => card.kind === 'legitimate'));
  }
});

test('browser bundle matches the validated source exactly', async () => {
  assert.equal(await readFile(new URL('../dist/cards.js', import.meta.url), 'utf8'), renderBundle(source));
});

test('every card accepts exactly its expected answer, including ordinary letters', () => {
  for (const card of source.cards) {
    const expected = card.options.filter((option) => option.correct).map((option) => option.id);
    assert.equal(grade(card, expected).exact, true, card.id);
    assert.equal(grade(card, []).exact, false, card.id);
    for (const id of expected) {
      assert.equal(grade(card, expected.filter((value) => value !== id)).exact, false, card.id);
    }
    for (const option of card.options.filter((option) => !option.correct)) {
      assert.equal(grade(card, [...expected, option.id]).exact, false, card.id);
    }
  }
});

test('grading distinguishes omitted and extra choices and rejects unknown ones', () => {
  const card = source.cards[0];
  const result = plain(grade(card, ['sender', 'greeting']));
  assert.deepEqual(result, { exact: false, selected: ['sender', 'greeting'], missed: ['code'], extra: ['greeting'] });
  assert.equal(grade(card, ['sender', 'code', 'unknown']).exact, false);
});

test('quick practice has eight unique cards and both kinds of letter', () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const cards = selectCards(source.cards, { mode: 'quick' });
    assert.equal(cards.length, 8);
    assert.equal(new Set(cards.map((card) => card.id)).size, 8);
    assert.equal(cards.filter((card) => card.kind === 'legitimate').length, 2);
    assert.equal(cards.filter((card) => card.kind === 'phishing').length, 6);
  }
});

test('full and thematic practice preserve the intended set without mutating it', () => {
  const order = source.cards.map((card) => card.id);
  assert.equal(selectCards(source.cards, { mode: 'full' }).length, source.cards.length);
  for (const topic of TOPICS) {
    const cards = selectCards(source.cards, { mode: 'topic', topic: topic.id });
    assert.equal(cards.length, source.cards.filter((card) => card.topic === topic.id).length);
    assert.ok(cards.every((card) => card.topic === topic.id));
  }
  assert.deepEqual(source.cards.map((card) => card.id), order);
  assert.deepEqual(plain(shuffle([1, 2, 3], () => 0)), [2, 3, 1]);
});

test('quick practice handles a small custom dataset without duplicates', () => {
  assert.equal(selectCards(source.cards.slice(0, 3), { mode: 'quick' }).length, 3);
  assert.equal(selectCards([], { mode: 'quick' }).length, 0);
});

test('summary counts exact answers, topics and the specific cards to retry', () => {
  const answers = [
    { card: source.cards[0], ...grade(source.cards[0], ['sender', 'code']) },
    { card: source.cards[1], ...grade(source.cards[1], ['none']) },
    { card: source.cards[4], ...grade(source.cards[4], ['address', 'bank']) },
  ];
  const result = plain(summarize(answers));
  assert.equal(result.exact, 2);
  assert.equal(result.total, 3);
  assert.deepEqual(result.mistakes.map((answer) => answer.card.id), [source.cards[1].id]);
  assert.deepEqual(result.topics, [{ topic: 'access', total: 2, exact: 1 }, { topic: 'payments', total: 1, exact: 1 }]);
});

for (const [name, change, message] of [
  ['duplicate ids', (data) => { data.cards[1].id = data.cards[0].id; }, /повторяющийся id/],
  ['missing answer explanations', (data) => { data.cards[0].options[0].explanation = ''; }, /непустая строка/],
  ['inconsistent ordinary letters', (data) => { data.cards[0].kind = 'legitimate'; }, /обычном письме/],
  ['inconsistent suspicious letters', (data) => { data.cards[0].options.at(-1).correct = true; }, /подозрительном письме/],
  ['missing neutral answer', (data) => { data.cards[0].options.pop(); }, /единый вариант/],
  ['real email domains', (data) => { data.cards[0].sender.address = 'person@gmail.com'; }, /вымышленные email/],
  ['live external links', (data) => { data.cards[0].links = [{ text: 'link', url: 'https://google.com' }]; }, /вымышленные домены/],
  ['script URLs', (data) => { data.cards[0].links = [{ text: 'link', url: 'javascript:alert(1)' }]; }, /HTTPS/],
  ['deceptive credentials in URL', (data) => { data.cards[0].links = [{ text: 'link', url: 'https://office.example@login.invalid/' }]; }, /учётных данных/],
  ['bidi control characters', (data) => { data.cards[0].body += '\u202e'; }, /управляющие символы/],
]) {
  test('validation rejects ' + name, () => {
    const data = clone();
    change(data);
    assert.throws(() => validateData(data), message);
  });
}
