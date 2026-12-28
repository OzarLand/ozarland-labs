/**
 * Plays the first lab in a real browser, as a learner would, on the built site.
 *
 *   node tests/browser/first-vm.ts [desktop|phone] [path of a Chromium browser]
 *
 * Without a path, it uses the Chrome of the machine.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { BASE, serve } from '../../tools/serve.ts';

const [device = 'desktop', executablePath] = process.argv.slice(2);
const results = path.resolve(import.meta.dirname, '../../test-results');
mkdirSync(results, { recursive: true });

const server = await serve(0);
const url = `http://localhost:${(server.address() as AddressInfo).port}${BASE}`;
const browser = await chromium.launch(executablePath ? { executablePath, args: ['--no-sandbox'] } : { channel: 'chrome' });
const name = `${browser.version().split('.')[0]}-${device}`;
const phone = device === 'phone';
const context = await browser.newContext(
  phone
    ? { viewport: { width: 390, height: 664 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
    : { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 2 },
);
const page = await context.newPage();
page.setDefaultTimeout(15_000);
const problems: string[] = [];
const outside: string[] = [];
page.on('pageerror', (error) => problems.push(error.message));
page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
context.on('request', (request) => request.url().startsWith(url) || outside.push(request.url()));

const shot = (step: string) => page.screenshot({ path: path.join(results, `${name}-${step}.png`) });
const ready = () => page.waitForFunction(() => document.documentElement.dataset.ready === 'yes', null, { timeout: 90_000 });
const startedIn = () => page.evaluate(() => Number(document.documentElement.dataset.startedIn));
const met = () => page.locator('#objectives li.met').count();
const tab = async (which: string) => phone && (await page.click(`[data-show="${which}"]`));
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shifted = () => page.evaluate(() => document.documentElement.scrollTop + document.body.scrollTop);

async function type(command: string): Promise<void> {
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

try {
  await page.goto(url);
  await shot('0-home');
  await page.click('.card');
  await shot('1-lab');
  assert.equal(await met(), 0);
  assert.equal(await overflow(), 0);
  await tab('terminal');
  await page.click('#start-button');
  await ready();
  const first = await startedIn();

  await type('openstack image list');
  await type('openstack keypair create --private-key mykey.pem mykey');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 1);
  await shot('2-key');

  // Without --wait: the VM must become ACTIVE by itself.
  await type('openstack server create --image cirros --flavor m1.small --network private --key-name mykey vm-demo');
  await page.waitForSelector('.vm-build');
  await type('openstack server list');
  await shot('3-build');
  await page.waitForSelector('.vm-active', { timeout: 15_000 });
  assert.equal(await met(), 3);
  await type('clear');
  await type('openstack server list');
  await page.waitForTimeout(800);
  await shot('4-active');
  await page.click('#toast');
  await page.waitForTimeout(800);
  await shot('5-end');
  assert.ok(await page.isVisible('#end'));
  assert.equal(await overflow(), 0);
  assert.equal(await shifted(), 0, 'the header stays in place');

  // A second visit finds the cloud and the client as they were left.
  await page.reload();
  assert.equal(await met(), 3);
  await tab('terminal');
  await page.click('#start-button');
  await ready();
  const second = await startedIn();
  await type('ls && openstack server delete vm-demo');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 1);

  // Starting over empties the cloud.
  await tab('lab');
  await page.click('#again');
  await page.click('#sure-yes');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 0);

  assert.deepEqual(problems, []);
  assert.deepEqual(outside, [], 'the page only talks to its own site');
  console.log(`${name}: passed. Start: ${first} ms, then ${second} ms.`);
} catch (error) {
  await shot('failure');
  console.error(problems);
  throw error;
} finally {
  await browser.close();
  server.close();
}
