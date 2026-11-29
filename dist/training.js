(function (root) {
  'use strict';

  function shuffle(items, random = Math.random) {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const next = Math.floor(random() * (index + 1));
      [copy[index], copy[next]] = [copy[next], copy[index]];
    }
    return copy;
  }

  function selectCards(cards, { mode, topic }, random = Math.random) {
    if (mode === 'topic') return shuffle(cards.filter((card) => card.topic === topic), random);
    if (mode === 'full') return shuffle(cards, random);
    const legitimate = shuffle(cards.filter((card) => card.kind === 'legitimate'), random);
    const phishing = shuffle(cards.filter((card) => card.kind === 'phishing'), random);
    const selected = [...legitimate.slice(0, 2), ...phishing.slice(0, 6)];
    const ids = new Set(selected.map((card) => card.id));
    const remaining = shuffle(cards.filter((card) => !ids.has(card.id)), random);
    selected.push(...remaining.slice(0, Math.max(0, 8 - selected.length)));
    return shuffle(selected, random);
  }

  function grade(card, selected) {
    const chosen = new Set(selected);
    const expected = new Set(card.options.filter((option) => option.correct).map((option) => option.id));
    const missed = [...expected].filter((id) => !chosen.has(id));
    const extra = [...chosen].filter((id) => !expected.has(id));
    return { exact: !missed.length && !extra.length, selected: [...chosen], missed, extra };
  }

  function summarize(answers) {
    const topics = new Map();
    let exact = 0;
    for (const answer of answers) {
      const result = topics.get(answer.card.topic) || { topic: answer.card.topic, total: 0, exact: 0 };
      result.total += 1;
      if (answer.exact) { result.exact += 1; exact += 1; }
      topics.set(answer.card.topic, result);
    }
    return { total: answers.length, exact, mistakes: answers.filter((answer) => !answer.exact), topics: [...topics.values()] };
  }

  root.SecurityLetterTraining = Object.freeze({ shuffle, selectCards, grade, summarize });
})(globalThis);
