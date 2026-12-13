// Run with Playwright installed. Optional CHROMIUM_PATH for system Chromium.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');

(async () => {
  const server = spawn('python3', ['-u', '-c', 'from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer; s=ThreadingHTTPServer(("127.0.0.1",0),SimpleHTTPRequestHandler); print(s.server_port); s.serve_forever()'],
    {cwd: path.join(__dirname, '../..'), stdio: ['ignore', 'pipe', 'ignore']});
  let browser;
  try {
    const [port] = await once(server.stdout, 'data');
    browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox']});
    const page = await browser.newPage({viewport: {width: 375, height: 812}, isMobile: true, hasTouch: true});
    await page.route('https://cdn.jsdelivr.net/**', route => route.abort());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + port.toString().trim() + '/budget/#budget');
    const tab = name => page.getByRole('tab', {name, exact: true});
    const state = () => page.evaluate(() => JSON.stringify(LCBudget.get()));
    await page.evaluate(() => {
      const s = LCBudget.get();
      s.items = [{id: 'test-expense', name: 'Sample groceries', amount: 150, direction: 'out', frequency: 'weekly', active: true, source: 'manual', kind: 'fixed'}];
      s.transactions = [];
      HF.save(s);
      LCBudget.render();
    });
    const original = await state();
    await tab('Actual').click();
    assert.match(await page.locator('#app').innerText(), /No transactions counted/);
    assert.equal(await page.locator('.stats').count(), 0);
    const now = await page.evaluate(() => HF.toISO(new Date()));
    await page.evaluate(date => {
      const s = LCBudget.get();
      s.transactions.push(HF.newTransaction({date, amount: 1000, merchant: 'Recorded income'}));
      s.transactions.push(HF.newTransaction({date, amount: -250, merchant: 'Recorded expense'}));
      s.transactions.push(HF.newTransaction({date, amount: -300, internal_transfer: true}));
      LCBudget.render();
    }, now);
    assert.match(await page.locator('.stats').innerText(), /\$1,000[\s\S]*\$250[\s\S]*\$750/);
    await page.getByRole('button', {name: 'Previous period'}).click();
    assert.match(await page.locator('#app').innerText(), /No transactions counted/);
    await page.getByRole('button', {name: 'Next period'}).click();
    const afterTx = await state();
    await tab('Projected').click();
    await tab('Weekly').click();
    const row = page.locator('section').last().getByRole('button', {name: /sample groceries/i});
    await row.click();
    await page.locator('[name="projectedAmount"]').fill('50');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    assert.match(await row.innerText(), /150[\s\S]*50/);
    assert.equal(await state(), afterTx);
    const section = page.locator('section').last();
    await section.getByRole('button', {name:'Add', exact: true}).click();
    await page.locator('[name="label"]').fill('Test cost');
    await page.locator('[name="projectedAmount"]').fill('25');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    assert.match(await section.innerText(), /Test cost/);
    assert.match(await page.locator('.kv').first().innerText(), /\+\$75\.00\/wk/);
    await page.locator('.stats').getByRole('button', {name: /expenses/i}).click();
    assert.match(await page.locator('#sheet').innerText(), /Projected additions/);
    await page.locator('[data-act="close-sheet"]').click();
    assert.equal(await state(), afterTx);
    await tab('Current Budget').click();
    assert.equal(await page.getByText('Test cost').count(), 0);
    await page.reload();
    assert.equal(await state(), original);
    await tab('Projected').click();
    await tab('Weekly').click();
    assert.match(await page.locator('.kv').first().innerText(), /\+\$75\.00\/wk/);
    await page.getByRole('button', {name: /Test cost/}).click();
    await page.getByRole('button', {name: 'Remove projected line'}).click();
    assert.match(await page.locator('.kv').first().innerText(), /\+\$100\.00\/wk/);
    await row.click();
    await page.getByRole('button', {name: 'Use current amount'}).click();
    assert.match(await page.locator('.kv').first().innerText(), /\$0\.00\/wk/);
    assert.equal(await state(), original);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    console.log('Actual and projected budgets passed browser tests.');
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
