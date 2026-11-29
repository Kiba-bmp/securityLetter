// Optional end-to-end checks using an installed Chrome and Node 22+. No npm packages required.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const profile = await mkdtemp(join(tmpdir(), 'security-letter-chrome-'));
const chrome = spawn(process.env.CHROME_BIN || 'google-chrome', [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
  '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
let sequence = 0;
let buffer = '';
let stderr = '';
let stopped = false;
const pending = new Map();
const exceptions = [];
const requests = [];
for (const pipe of [chrome.stdio[3], chrome.stdio[4]]) {
  pipe.on('error', (error) => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error(`Chrome pipe failed: ${error.message}. ${stderr}`));
    }
    pending.clear();
  });
}
chrome.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-3000); });
chrome.on('error', (error) => {
  stopped = true;
  for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(error); }
  pending.clear();
});
chrome.on('exit', (code) => {
  stopped = true;
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(new Error(`Chrome exited (${code}): ${stderr}`));
  }
  pending.clear();
});
chrome.stdio[4].setEncoding('utf8');
chrome.stdio[4].on('data', (chunk) => {
  buffer += chunk;
  let delimiter;
  while ((delimiter = buffer.indexOf('\0')) !== -1) {
    const raw = buffer.slice(0, delimiter);
    buffer = buffer.slice(delimiter + 1);
    if (!raw) continue;
    const message = JSON.parse(raw);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, timer } = pending.get(message.id);
      clearTimeout(timer);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params);
    else if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request.url);
  }
});

function command(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    if (stopped) { reject(new Error('Chrome is unavailable. Set CHROME_BIN to an installed browser.')); return; }
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${method}. ${stderr}`)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
}

try {
  const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => command(method, params, sessionId);
  const evaluate = async (fn, ...args) => {
    const result = await send('Runtime.evaluate', {
      expression: `(${fn.toString()})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Browser evaluation failed');
    return result.result.value;
  };
  const click = (selector) => evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error('Element not found: ' + selector);
    element.click();
  }, selector);
  const screenshot = async (name) => {
    if (!process.env.SCREENSHOT_DIR) return;
    const { cssContentSize } = await send('Page.getLayoutMetrics');
    const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } });
    await mkdir(process.env.SCREENSHOT_DIR, { recursive: true });
    await writeFile(join(process.env.SCREENSHOT_DIR, name + '.png'), Buffer.from(image.data, 'base64'));
  };
  const assertFits = async () => assert.equal(await evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Horizontal page overflow');
  const correctAnswer = () => evaluate(() => {
    const card = SecurityLetterData.cards.find((card) => card.id === document.getElementById('exercise').dataset.cardId);
    for (const input of document.querySelectorAll('#options input')) {
      const expected = card.options.find((option) => option.id === input.value).correct;
      if (input.checked !== expected) input.click();
    }
    document.getElementById('check').click();
    return card.id;
  });
  await send('Page.enable');
  await send('Page.bringToFront');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const file = fileURLToPath(new URL('../dist/index.html', import.meta.url));
  await send('Page.navigate', { url: process.env.TEST_URL || pathToFileURL(file).href });
  const startTime = Date.now();
  while (!(await evaluate(() => document.readyState === 'complete' && document.querySelectorAll('#topic option').length === 6))) {
    if (Date.now() - startTime > 10000) throw new Error('Application did not initialize');
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  await assertFits();
  await screenshot('home-desktop');

  await click('[data-open-rules]');
  assert.equal(await evaluate(() => document.getElementById('rules').open), true);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await evaluate(() => document.getElementById('rules').open), false);

  await click('input[value="full"]');
  await click('#start');
  const total = await evaluate(() => SecurityLetterData.cards.length);
  await click('#check');
  assert.equal(await evaluate(() => document.getElementById('error').hidden), false, 'Empty submission must be rejected');
  await click('#options input:not([value="none"])');
  await click('#options input[value="none"]');
  assert.equal(await evaluate(() => [...document.querySelectorAll('#options input:checked')].map((input) => input.value).join(',')), 'none');
  await click('#options input:not([value="none"])');
  assert.equal(await evaluate(() => document.querySelector('#options input[value="none"]').checked), false);
  await evaluate(() => { for (const input of document.querySelectorAll('#options input:checked')) input.click(); });
  await click('#exit-button');
  assert.equal(await evaluate(() => document.getElementById('exit-dialog').open), true);
  await click('#continue-training');
  assert.equal(await evaluate(() => !document.getElementById('exercise').hidden), true);

  const seen = new Set();
  for (let index = 0; index < total; index += 1) {
    seen.add(await correctAnswer());
    assert.equal(await evaluate(() => document.getElementById('feedback-title').textContent), 'Вы заметили всё важное');
    assert.equal(await evaluate(() => document.getElementById('fieldset').disabled), true);
    // Submitting the form again must not grant additional points.
    await evaluate(() => document.getElementById('answers').dispatchEvent(new Event('submit', { cancelable: true })));
    await assertFits();
    if (!index) await screenshot('training-desktop');
    await click('#next');
  }
  assert.equal(seen.size, total);
  assert.equal(await evaluate(() => document.getElementById('score').textContent), total + ' из ' + total);
  assert.equal(await evaluate(() => document.getElementById('retry-errors').hidden), true);
  await screenshot('summary-desktop');
  console.log('PASS: complete ' + total + '-card run, exact scoring, neutral choices, dialogs and duplicate-submit guard');

  await click('#back-home');
  await click('input[value="topic"]');
  assert.equal(await evaluate(() => document.getElementById('topic-picker').hidden), false);
  await click('#start');
  const topicTotal = await evaluate(() => SecurityLetterData.cards.filter((card) => card.topic === document.getElementById('topic').value).length);
  assert.equal(await evaluate(() => document.getElementById('step').textContent), 'Письмо 1 из ' + topicTotal);
  const failed = [];
  for (let index = 0; index < topicTotal; index += 1) {
    if (index < 2) {
      failed.push(await evaluate(() => {
        const card = SecurityLetterData.cards.find((card) => card.id === document.getElementById('exercise').dataset.cardId);
        document.querySelector('#options input[value="' + card.options.find((option) => !option.correct).id + '"]').click();
        document.getElementById('check').click();
        return card.id;
      }));
    } else await correctAnswer();
    await click('#next');
  }
  assert.equal(await evaluate(() => document.getElementById('score').textContent), (topicTotal - 2) + ' из ' + topicTotal);
  assert.equal(await evaluate(() => document.querySelectorAll('#review-list details').length), 2);
  await click('#review-list summary');
  assert.equal(await evaluate(() => document.querySelector('#review-list details').open), true);
  await click('#retry-errors');
  const retried = [await correctAnswer()];
  await click('#next');
  retried.push(await correctAnswer());
  await click('#next');
  assert.deepEqual(retried.sort(), failed.sort());
  assert.equal(await evaluate(() => document.getElementById('score').textContent), '2 из 2');
  await click('#restart');
  assert.equal(await evaluate(() => document.getElementById('step').textContent), 'Письмо 1 из 2');
  await click('#exit-button');
  await click('#confirm-exit');
  assert.equal(await evaluate(() => document.getElementById('home').hidden), false);
  console.log('PASS: thematic training, mistake review, exact retry set, restart and exit reset');

  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await assertFits();
  await screenshot('home-mobile');
  await click('input[value="quick"]');
  await click('#start');
  assert.equal(await evaluate(() => document.getElementById('step').textContent), 'Письмо 1 из 8');
  await assertFits();
  await screenshot('training-mobile');
  await correctAnswer();
  await assertFits();
  await screenshot('feedback-mobile');
  await click('#exit-button');
  await click('#confirm-exit');

  // Long domains and filenames must also fit at the smallest supported layout.
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await click('input[value="full"]');
  await click('#start');
  for (let index = 0; index < total; index += 1) {
    await assertFits();
    await correctAnswer();
    await assertFits();
    await click('#next');
  }
  await assertFits();
  await click('#back-home');

  // Treat generated content as text, even when a local card includes HTML-like characters.
  await evaluate(() => {
    SecurityLetterData.cards = [SecurityLetterData.cards[0]];
    SecurityLetterData.cards[0].body = '<img src=x onerror="window.injected=true">';
  });
  await click('input[value="full"]');
  await click('#start');
  assert.equal(await evaluate(() => document.querySelector('#mail-body img') === null && !window.injected), true);
  assert.equal(await evaluate(() => document.getElementById('mail-body').textContent), '<img src=x onerror="window.injected=true">');
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await assertFits();
  assert.deepEqual(exceptions, [], 'Uncaught browser exceptions');
  assert.deepEqual(requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:')
    && !(process.env.TEST_URL && new URL(url).origin === new URL(process.env.TEST_URL).origin)), [], 'Unexpected external requests');
  console.log('PASS: 375px and 320px layouts, ' + (process.env.TEST_URL ? 'local HTTP' : 'offline file') + ' startup, text-only rendering and no external requests');
} finally {
  if (!stopped) {
    try { await command('Browser.close'); } catch { chrome.kill('SIGTERM'); }
  }
  if (!stopped) await new Promise((resolve) => chrome.once('exit', resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
