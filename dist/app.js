(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const data = window.SecurityLetterData;
  const training = window.SecurityLetterTraining;
  if (!data?.cards?.length || !training) {
    byId('load-error').textContent = 'Не удалось загрузить карточки. Проверьте, что рядом с index.html находятся cards.js, training.js и app.js.';
    byId('load-error').hidden = false;
    byId('start').disabled = true;
    return;
  }

  const { shuffle, selectCards, grade, summarize } = training;
  const topics = new Map(data.topics.map((topic) => [topic.id, topic]));
  let deck = [];
  let answers = [];
  let cardIndex = 0;
  let graded = false;
  let screen = 'home';
  let sessionLabel = '';
  let mistakes = [];
  let optionOrder = [];
  let rulesTrigger = null;

  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const focus = (id) => byId(id).focus();
  const inputs = () => [...byId('options').querySelectorAll('input')];
  const cardWord = (count) => {
    const lastTwo = count % 100;
    if (lastTwo >= 11 && lastTwo <= 14) return 'писем';
    if (count % 10 === 1) return 'письмо';
    if (count % 10 >= 2 && count % 10 <= 4) return 'письма';
    return 'писем';
  };

  function showScreen(next) {
    screen = next;
    for (const id of ['home', 'exercise', 'summary']) byId(id).hidden = id !== next;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function updatePicker() {
    const mode = document.querySelector('input[name="mode"]:checked').value;
    const topic = topics.get(byId('topic').value);
    byId('topic-picker').hidden = mode !== 'topic';
    byId('topic-description').textContent = topic.description;
    const count = mode === 'topic' ? data.cards.filter((card) => card.topic === topic.id).length
      : mode === 'full' ? data.cards.length : Math.min(8, data.cards.length);
    byId('start-note').textContent = count + ' ' + cardWord(count) + ' · с объяснением каждого ответа';
    byId('start').disabled = count === 0;
  }

  function renderMail(card) {
    byId('subject').textContent = card.subject;
    byId('sender-name').textContent = card.sender.name;
    byId('sender-address').textContent = '<' + card.sender.address + '>';
    byId('recipient').textContent = card.recipient.name + ' <' + card.recipient.address + '>';
    byId('mail-body').textContent = card.body;
    byId('context').textContent = card.context;
    byId('mail-links').replaceChildren(...card.links.map((link) => {
      const preview = make('div', 'link-preview');
      preview.append(make('span', 'link-caption', 'Ссылка в письме'), make('strong', '', link.text),
        make('span', 'link-caption', 'Фактический адрес'), make('code', '', link.url));
      return preview;
    }));
    byId('mail-links').hidden = !card.links.length;
    byId('mail-attachments').replaceChildren(make('span', 'attachment-label', 'Вложения'),
      ...card.attachments.map((name) => make('span', 'attachment', name)));
    byId('mail-attachments').hidden = !card.attachments.length;
  }

  function showCard() {
    const card = deck[cardIndex];
    graded = false;
    byId('exercise').dataset.cardId = card.id;
    byId('session-label').textContent = sessionLabel;
    byId('step').textContent = 'Письмо ' + (cardIndex + 1) + ' из ' + deck.length;
    byId('progress').max = deck.length;
    byId('progress').value = cardIndex + 1;
    byId('card-topic').textContent = topics.get(card.topic).title;
    byId('card-difficulty').textContent = data.difficulties[card.difficulty];
    renderMail(card);
    optionOrder = [...shuffle(card.options.filter((option) => option.id !== 'none')),
      card.options.find((option) => option.id === 'none')];
    byId('options').replaceChildren(...optionOrder.map((option) => {
      const label = make('label', 'option');
      const input = make('input');
      input.type = 'checkbox';
      input.value = option.id;
      const copy = make('span', 'option-copy', option.text);
      label.append(input, copy);
      return label;
    }));
    byId('error').hidden = true;
    byId('feedback').hidden = true;
    byId('fieldset').disabled = false;
    byId('check').hidden = false;
    byId('scoring-note').hidden = false;
  }

  function begin(cards, label) {
    if (!cards.length) return;
    deck = [...cards];
    answers = [];
    mistakes = [];
    cardIndex = 0;
    sessionLabel = label;
    showScreen('exercise');
    showCard();
    focus('exercise-title');
  }

  function showFeedback(card, result) {
    for (const input of inputs()) {
      const option = card.options.find((entry) => entry.id === input.value);
      const matches = input.checked === option.correct;
      const label = input.parentElement;
      if (!matches || input.checked) {
        label.classList.add(matches ? 'option-correct' : 'option-error');
        label.querySelector('.option-copy').append(make('span', 'option-status',
          matches ? 'Верно' : input.checked ? 'Лишняя отметка' : 'Пропущено'));
      }
    }
    byId('fieldset').disabled = true;
    byId('check').hidden = true;
    byId('scoring-note').hidden = true;
    byId('feedback').classList.toggle('feedback-exact', result.exact);
    byId('feedback-symbol').textContent = result.exact ? '✓' : '?';
    byId('feedback-kicker').textContent = result.exact ? 'Точный ответ' : 'Учимся на деталях';
    byId('feedback-title').textContent = result.exact ? 'Вы заметили всё важное' : 'Разберём это письмо';
    byId('explanations').replaceChildren(...optionOrder.map((option) => {
      const selected = result.selected.includes(option.id);
      const matches = selected === option.correct;
      const item = make('li', matches ? 'explanation' : 'explanation explanation-error');
      let status = selected ? 'Выбрано верно' : 'Верно оставлено без отметки';
      if (!matches) status = selected ? 'Лишняя отметка' : 'Верный вариант пропущен';
      item.append(make('span', 'explanation-status', status), make('strong', '', option.text),
        make('p', '', option.explanation));
      return item;
    }));
    byId('advice').textContent = card.advice;
    byId('next').textContent = cardIndex + 1 === deck.length ? 'Посмотреть результат' : 'Следующее письмо';
    byId('feedback-progress').textContent = 'Разобрано ' + answers.length + ' из ' + deck.length;
    byId('feedback').hidden = false;
    focus('feedback-title');
  }

  function renderReview(result) {
    byId('review-section').hidden = !result.mistakes.length;
    byId('review-list').replaceChildren(...result.mistakes.map((answer) => {
      const details = make('details', 'review-card');
      const summary = make('summary');
      summary.append(make('span', '', answer.card.subject), make('span', 'review-count',
        answer.missed.length + ' пропущено · ' + answer.extra.length + ' лишних'));
      const content = make('div', 'review-content');
      content.append(make('p', 'review-context', answer.card.context));
      const problems = make('ul');
      for (const option of answer.card.options) {
        if (!answer.missed.includes(option.id) && !answer.extra.includes(option.id)) continue;
        const item = make('li');
        item.append(make('strong', '', (answer.missed.includes(option.id) ? 'Пропущено: ' : 'Лишняя отметка: ') + option.text),
          make('p', '', option.explanation));
        problems.append(item);
      }
      const correct = answer.card.options.filter((option) => option.correct).map((option) => option.text).join('; ');
      content.append(problems, make('p', 'review-correct', 'Верный ответ: ' + correct + '.'),
        make('p', '', answer.card.advice));
      details.append(summary, content);
      return details;
    }));
  }

  function showSummary() {
    const result = summarize(answers);
    mistakes = result.mistakes.map((answer) => answer.card);
    byId('summary-label').textContent = sessionLabel + ' · завершена';
    byId('result').textContent = result.exact === result.total ? 'Все детали на месте' : 'Есть что закрепить';
    byId('summary-message').textContent = result.exact === result.total
      ? 'Все письма разобраны точно. Попробуйте другие темы и сохраните привычку проверять необычные просьбы.'
      : 'Ошибки помогают понять, на что смотреть. Вернитесь к сложным письмам и попробуйте ещё раз.';
    byId('score').textContent = result.exact + ' из ' + result.total;
    byId('score-description').textContent = 'Все верные признаки без лишних отметок.';
    byId('topic-results').replaceChildren(...result.topics.map((entry) => {
      const row = make('div', 'topic-result');
      const heading = make('div', 'topic-result-heading');
      heading.append(make('span', '', topics.get(entry.topic).title),
        make('strong', '', entry.exact + ' из ' + entry.total));
      const bar = make('progress');
      bar.max = entry.total;
      bar.value = entry.exact;
      bar.setAttribute('aria-label', topics.get(entry.topic).title + ': точных ответов ' + entry.exact + ' из ' + entry.total);
      row.append(heading, bar);
      return row;
    }));
    byId('retry-errors').hidden = !mistakes.length;
    byId('retry-errors').textContent = 'Повторить ошибки (' + mistakes.length + ')';
    byId('restart').classList.toggle('button-primary', !mistakes.length);
    byId('restart').classList.toggle('button-secondary', Boolean(mistakes.length));
    renderReview(result);
    showScreen('summary');
    focus('result');
  }

  function returnHome() {
    deck = [];
    answers = [];
    mistakes = [];
    graded = false;
    byId('review-list').replaceChildren();
    showScreen('home');
    focus('home-title');
  }

  function requestHome() {
    if (screen === 'exercise') byId('exit-dialog').showModal();
    else if (screen !== 'home') returnHome();
  }

  byId('card-count').textContent = data.cards.length;
  const lastTwo = data.cards.length % 100;
  byId('card-count-label').textContent = lastTwo >= 11 && lastTwo <= 14 ? 'сценариев'
    : data.cards.length % 10 === 1 ? 'сценарий' : data.cards.length % 10 >= 2 && data.cards.length % 10 <= 4 ? 'сценария' : 'сценариев';
  byId('topic-count').textContent = data.topics.length;
  byId('full-description').textContent = data.cards.length + ' ' + cardWord(data.cards.length);
  byId('topic').replaceChildren(...data.topics.map((topic) => {
    const option = make('option', '', topic.title);
    option.value = topic.id;
    return option;
  }));
  byId('start-form').addEventListener('change', updatePicker);
  byId('start-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const mode = document.querySelector('input[name="mode"]:checked').value;
    const topic = byId('topic').value;
    const label = mode === 'full' ? 'Полная тренировка' : mode === 'topic' ? topics.get(topic).title : 'Короткая практика';
    begin(selectCards(data.cards, { mode, topic }), label);
  });

  byId('options').addEventListener('change', (event) => {
    const changed = event.target;
    if (graded || !changed.matches('input')) return;
    if (changed.checked) {
      for (const input of inputs()) {
        if ((changed.value === 'none' && input !== changed) || (changed.value !== 'none' && input.value === 'none')) input.checked = false;
      }
    }
    byId('error').hidden = true;
  });

  byId('answers').addEventListener('submit', (event) => {
    event.preventDefault();
    if (graded || screen !== 'exercise') return;
    const selected = inputs().filter((input) => input.checked).map((input) => input.value);
    if (!selected.length) {
      byId('error').textContent = 'Выберите хотя бы один вариант. Если явных признаков нет, отметьте последний.';
      byId('error').hidden = false;
      inputs()[0].focus();
      return;
    }
    const card = deck[cardIndex];
    const result = grade(card, selected);
    graded = true;
    answers.push({ card, ...result });
    byId('error').hidden = true;
    showFeedback(card, result);
  });

  byId('next').addEventListener('click', () => {
    if (!graded || screen !== 'exercise') return;
    if (cardIndex + 1 === deck.length) { showSummary(); return; }
    cardIndex += 1;
    showCard();
    window.scrollTo({ top: 0, behavior: 'instant' });
    focus('exercise-title');
  });
  byId('restart').addEventListener('click', () => begin(shuffle(deck), sessionLabel));
  byId('retry-errors').addEventListener('click', () => begin(shuffle(mistakes), 'Повтор ошибок'));
  byId('back-home').addEventListener('click', returnHome);
  byId('brand-button').addEventListener('click', requestHome);
  byId('exit-button').addEventListener('click', requestHome);
  byId('continue-training').addEventListener('click', () => byId('exit-dialog').close());
  byId('confirm-exit').addEventListener('click', () => { byId('exit-dialog').close(); returnHome(); });

  for (const button of document.querySelectorAll('[data-open-rules]')) {
    button.addEventListener('click', () => { rulesTrigger = button; byId('rules').showModal(); });
  }
  for (const button of document.querySelectorAll('[data-close-rules]')) {
    button.addEventListener('click', () => byId('rules').close());
  }
  byId('rules').addEventListener('close', () => rulesTrigger?.focus());
  updatePicker();
})();
