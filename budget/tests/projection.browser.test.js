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
      s.categories.push(
        {id:'test-food', name:'Test food', type:'living', icon:'food', order:10},
        {id:'test-home', name:'Test home', type:'living', icon:'home', order:20});
      const line = (id, name, amount, direction, categoryId, frequency = 'weekly') =>
        ({id, name, amount, direction, categoryId, frequency, active: true, source: 'manual', kind: 'fixed'});
      s.items = [
        line('test-income', 'Sample pay', 900, 'in', null),
        line('test-expense', 'Sample groceries', 150, 'out', 'test-food'),
        line('test-home-item', 'Sample rent', 370, 'out', 'test-home'),
        line('test-once', 'Sample trip', 250, 'out', null, 'oneoff')];
      s.transactions = [];
      HF.save(s);
      LCBudget.render();
    });
    const original = await state();
    assert.equal(await tab('Actual').getAttribute('aria-selected'), 'true');
    assert.equal(await tab('Current Budget').count(), 0);
    assert.match(await page.locator('.stats').first().innerText(), /Expenses/);
    await page.evaluate(() => {
      LCBudget.get().transactions.push(HF.newTransaction({amount: -250, merchant: 'Recorded expense'}));
    });
    const afterTx = await state();
    const food = page.locator('.grp').filter({has:page.getByText('Test food', {exact:true})});
    const openFood = async () => {
      const header = food.locator('.cat-row');
      if (await header.getAttribute('aria-expanded') === 'false') await header.click();
    };
    await openFood();
    const layout = async () => ({
      groups: await page.locator('section h2').evaluateAll(els => els.map(e => e.firstChild.textContent.trim())),
      categories: await page.locator('.cat-row .name').allTextContents(),
      rows: await page.locator('section .item-row .name').allTextContents()
    });
    const expected = await layout();
    assert.deepEqual(expected.groups, ['Earnings', 'Expenses', 'One-offs']);
    await tab('Projected').click();
    await tab('Weekly').click();
    assert.deepEqual(await layout(), expected);
    assert.equal(await page.locator('[data-act="del-item"]').count(), 0);
    const row = food.locator('[data-act="project-edit"][data-id="test-expense"]');
    await row.click();
    await page.locator('[name="projectedAmount"]').fill('50');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    assert.match(await row.innerText(), /150[\s\S]*50/);
    assert.equal(await state(), afterTx);
    await food.getByRole('button', {name:'Add', exact: true}).click();
    assert.equal(await page.locator('[name="categoryId"]').inputValue(), 'test-food');
    await page.locator('[name="label"]').fill('Test cost');
    await page.locator('[name="projectedAmount"]').fill('25');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    assert.match(await food.innerText(), /Test cost/);
    assert.match(await page.locator('.kv').first().innerText(), /\+\$75\.00\/wk/);
    await page.locator('.stats').getByRole('button', {name: /expenses/i}).click();
    assert.match(await page.locator('#sheet').innerText(), /Test food/);
    await page.locator('[data-act="close-sheet"]').click();
    await food.getByRole('button', {name: /Details/}).click();
    assert.equal(await page.locator('[data-act="edit-cat"]').count(), 0);
    assert.match(await page.locator('.hero').innerText(), /75\.00/);
    await page.getByRole('button', {name:'Back', exact:true}).click();
    assert.equal(await state(), afterTx);
    await tab('Actual').click();
    assert.equal(await state(), afterTx);
    assert.equal(await page.getByText('Test cost').count(), 0);
    assert.match(await food.locator('[data-act="edit-item"][data-id="test-expense"]').innerText(), /150\.00/);
    await page.reload();
    assert.equal(await state(), original);
    await tab('Projected').click();
    await tab('Weekly').click();
    assert.match(await page.locator('.kv').first().innerText(), /\+\$75\.00\/wk/);
    await openFood();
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
