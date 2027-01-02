import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:4173';
const output = process.env.SCREENSHOT_DIR || 'regression-screenshots';
const widths = [320, 390, 768, 920, 1024, 1440];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
async function visible(locator) {
  await locator.waitFor({ state: 'visible', timeout: 10000 });
}
async function layout(page, width) {
  const viewport = await page.evaluate(() => ({
    scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    width: document.documentElement.clientWidth
  }));
  assert(viewport.scroll <= viewport.width + 1, 'Horizontal overflow at ' + width + 'px: ' + JSON.stringify(viewport));
  await visible(page.locator('h1').first());
}
async function anchors(page) {
  assert.deepEqual(await page.locator('a[href^="#"]').evaluateAll(links => links
    .map(a => a.getAttribute('href')).filter(h => h.length > 1 && !document.getElementById(decodeURIComponent(h.slice(1))))), [], 'Broken internal anchor');
}
async function avatar(page) {
  const img = page.locator('header img.brand-avatar');
  await visible(img);
  await img.evaluate(el => el.decode());
  assert(await img.evaluate(el => el.naturalWidth > 0 && el.getBoundingClientRect().width >= 30), 'Avatar missing or disproportionately small');
}
try {
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname === '/api/auth' && route.request().method() === 'GET') return route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Guest session"}' });
      if (url.pathname.startsWith('/api/')) return route.abort();
      
      if (url.origin === origin && ['GET', 'HEAD'].includes(route.request().method())) return route.continue();
      return route.abort();
    });
    const goto = async route => {
      const res = await page.goto(origin + route, { waitUntil: 'networkidle' });
      assert(res?.ok(), 'Failed route ' + route);
    };
    try {
      await goto('/');
      await visible(page.locator('.ticket').first());
      await layout(page, width);
      assert.equal(await page.locator('#identity').innerText(), 'Guest workspace');
      assert.equal(await page.locator('#total').innerText(), '4');
      await page.locator('#newBtn').click();
      await visible(page.locator('#editDialog'));
      await page.locator('#ticketForm input[name="title"]').fill('Synthetic regression ticket');
      await page.locator('#ticketForm textarea[name="description"]').fill('Local test data only');
      await page.getByRole('button', { name: 'Save ticket' }).click();
      await visible(page.getByRole('button', { name: /Synthetic regression ticket/ }));
      assert.equal(await page.locator('#total').innerText(), '5');
      await page.reload();
      await visible(page.getByRole('button', { name: /Synthetic regression ticket/ }));
      await page.locator('#search').fill('Synthetic regression ticket');
      assert.equal(await page.locator('.ticket').count(), 1);
      await page.getByRole('button', { name: /Synthetic regression ticket/ }).click();
      await page.locator('#ticketForm select[name="status"]').selectOption('Resolved');
      await page.getByRole('button', { name: 'Save ticket' }).click();
      await page.locator('#filter').selectOption('Resolved');
      await visible(page.getByRole('button', { name: /Synthetic regression ticket/ }));
      await page.getByRole('button', { name: /Synthetic regression ticket/ }).click();
      page.once('dialog', d => d.accept());
      await page.locator('#deleteBtn').click();
      await page.getByRole('button', { name: /Synthetic regression ticket/ }).waitFor({ state: 'detached' });
      assert.equal(await page.locator('#total').innerText(), '4');
      await page.locator('#search').fill('');
      await page.locator('#filter').selectOption('');
      await page.screenshot({ path: path.join(output, 'guest-' + width + '.png') });
      assert.deepEqual(errors, [], 'Uncaught browser errors at ' + width);
      console.log('PASS ' + width + 'px');
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
