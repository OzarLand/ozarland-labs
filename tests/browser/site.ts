/**
 * Plays labs in a real browser, as a learner would, on the built site.
 *
 *   node tests/browser/site.ts [desktop|phone] [path of a Chromium browser]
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

const beginners = 'paths/use-openstack/';
const kolla = 'paths/kolla-ansible/';

/** Goes from the page of a path, or from the home page, to a lab and starts its terminal. */
async function openLab(id: string, from = kolla): Promise<void> {
  await page.goto(url + from);
  await page.click(`[data-lab="${id}"]`);
  // Until its script is there, the page does not hear the tabs.
  await page.waitForSelector('#start-button:enabled', { state: 'attached' });
  await tab('terminal');
  await page.click('#start-button');
  await ready();
}

async function type(command: string): Promise<void> {
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

try {
  await page.goto(url);
  await shot('0-home');
  assert.equal(await page.locator('.way').count(), 5);
  assert.equal(await overflow(), 0);
  await page.click(`a[href^="${beginners}"]`);
  await page.waitForSelector('[data-lab="first-vm"]');
  await shot('0-path');
  assert.equal(await overflow(), 0);
  await page.click('[data-lab="first-vm"]');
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

  // Questions: a wrong answer says why and leaves the others open.
  await page.goto(url);
  assert.match(await page.innerText(`a[href^="${beginners}"]`), /1 of \d+ done/);
  await page.goto(url + beginners);
  assert.match(await page.innerText('[data-lab="first-vm"]'), /Done/);
  await page.click('[data-lab="look-around"]');
  assert.match(await page.innerText('.bench'), /appears when you have finished/i);
  const choose = (objective: number, answer: string) =>
    page.locator('#objectives > li').nth(objective).getByRole('button', { name: answer, exact: true }).click();
  await choose(0, 'web-2');
  await page.waitForSelector('.choice.wrong');
  await shot('6-question');
  for (const [i, answer] of ['old-tests', '4 GB', 'web-1', '443, for https', '6'].entries()) await choose(i, answer);
  assert.equal(await met(), 5);
  assert.ok(await page.isVisible('#end'));

  // A hidden fault: its solution repairs it, then the page asks which one it was.
  await openLab('unreachable-vm', beginners);
  assert.equal(await met(), 1);
  const cause = () => page.locator('#solution [data-cause]:not([hidden])').getAttribute('data-cause');
  const before = await cause();
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) {
    await type(command);
  }
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 3);
  await type('clear');
  await type('ping -c 2 203.0.113.50');
  await page.waitForTimeout(800);
  await shot('7-repaired');
  await page.click('#toast');
  assert.ok(!(await page.isVisible('#lesson')));
  const labels: Record<string, string> = {
    'security-group': 'The security group lets nothing in from outside',
    stopped: 'The VM is stopped',
    'wrong-vm': 'The floating IP points to another VM',
  };
  await page.getByRole('button', { name: labels[before!]! }).click();
  await page.waitForSelector('#lesson');
  await page.waitForTimeout(500);
  await shot('8-lesson');
  assert.equal(await overflow(), 0);
  await page.click('#another');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 1);
  assert.notEqual(await cause(), before);

  // A compute host: the shell of the host, then the cloud again.
  await openLab('compute-down');
  assert.equal(await met(), 1);
  const fault = await cause();
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) {
    await type(command);
    if (command.startsWith('ssh')) await shot('9-ssh');
  }
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 3, null, { timeout: 40_000 });
  await page.waitForTimeout(1500);
  await shot(`9-compute-${fault}`);
  if (fault !== 'power') {
    await type('clear');
    await type('ssh compute-1');
    await type('docker exec nova_libvirt virsh list --all');
    await type('systemctl is-active kolla-nova_compute-container.service');
    await page.waitForTimeout(1500);
    await shot('9-host');
  }
  assert.equal(await overflow(), 0);

  // A whole maintenance, with a session that the restart of the host cuts.
  await openLab('drain-host');
  await shot('9-drain-start');
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) {
    if (command !== 'ssh compute-1 reboot') await type(command);
    else {
      await type('ssh compute-1');
      await type('reboot');
    }
  }
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 5, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('9-drain');
  assert.equal(await overflow(), 0);

  // A network host.
  await openLab('no-address');
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 3, null, { timeout: 40_000 });
  await page.waitForTimeout(1500);
  await shot('9-no-address');
  assert.equal(await overflow(), 0);

  // The path about Kolla-Ansible. First lab: three empty servers, and questions.
  await page.goto(url);
  await page.click(`a[href="${kolla}#deploy"]`);
  await page.waitForSelector('[data-lab="kolla-open"]');
  await shot('8-path');
  assert.equal(await overflow(), 0);
  await openLab('kolla-servers');
  await type('ssh control-1 ip a');
  await type('ssh compute-2 free -h');
  await page.waitForTimeout(1500);
  await shot('8-servers');
  assert.equal(await overflow(), 0);

  // The installation, which the solution plays.
  await openLab('kolla-install');
  await shot('8-install-text');
  for (const command of await page.locator('#solution .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li:not(.met)').length === 0, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('8-install');
  assert.equal(await overflow(), 0);

  // The inventory, changed in the editor of the page.
  await openLab('kolla-inventory');
  await type('nano multinode');
  await page.waitForSelector('#editor-text');
  const inventory = await page.inputValue('#editor-text');
  await shot('8-editor');
  assert.equal(await overflow(), 0);
  const groups = '[control]\ncontrol-1\n[network]\ncontrol-1\n[compute]\ncompute-1\ncompute-2\n[monitoring]\ncontrol-1\n[storage]\n\n';
  await page.fill('#editor-text', groups + inventory.slice(inventory.indexOf('[deployment]')));
  await page.click('#editor [type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 3);
  await type('ansible -i multinode all -m ping');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 4, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('8-inventory');

  // The settings, and the passwords.
  await openLab('kolla-configuration');
  await shot('8-configuration-text');
  for (const command of await page.locator('#solution .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li:not(.met)').length === 0, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('8-configuration');
  assert.equal(await overflow(), 0);

  // Docker on three servers.
  await openLab('kolla-bootstrap');
  await type('kolla-ansible bootstrap-servers -i multinode');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 1, null, { timeout: 180_000 });
  await type('ssh compute-1 docker ps');
  await page.waitForTimeout(1500);
  await shot('8-bootstrap');
  assert.equal(await overflow(), 0);

  // A new cloud: the account, the script of Kolla-Ansible, and a first VM.
  await openLab('kolla-open');
  await shot('8-open-text');
  for (const command of await page.locator('#solution .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 2, null, { timeout: 60_000 });
  await type('ping -c 2 $(openstack floating ip list -f value -c "Floating IP Address")');
  await page.waitForTimeout(1500);
  await shot('8-open');
  assert.equal(await overflow(), 0);

  // The deploy host: the real kolla-ansible brings a setting to the hosts.
  await openLab('kolla-setting');
  assert.equal(await met(), 2);
  await type('mkdir -p /etc/kolla/config/nova');
  await type('echo "[DEFAULT]" > /etc/kolla/config/nova/nova-compute.conf');
  await type('echo "reserved_host_memory_mb = 4096" >> /etc/kolla/config/nova/nova-compute.conf');
  await type('kolla-ansible reconfigure -i multinode -t nova');
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 4, null, { timeout: 180_000 });
  await page.waitForTimeout(1500);
  await shot('9-kolla');
  assert.equal(await overflow(), 0);

  // Inside a VM, reached through another one.
  await openLab('no-internet');
  for (const command of ['ssh ubuntu@203.0.113.50', 'ssh 10.0.0.20', 'ping -c 2 10.0.0.1', 'resolvectl dns']) await type(command);
  await page.waitForTimeout(1500);
  await shot('9-no-internet-vm');
  await type('exit');
  await type('exit');
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 3, null, { timeout: 40_000 });
  await page.waitForTimeout(1500);
  await shot('9-no-internet');
  assert.equal(await overflow(), 0);

  // Volumes, on three hosts.
  await openLab('stuck-volume');
  await shot('9-stuck-volume-text');
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li.met').length === 2, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('9-stuck-volume');
  assert.equal(await overflow(), 0);

  // What happens on a host: its switch, its services, its hypervisor. And a VM that looks at the key.
  for (const lab of ['silent-host', 'restart-services', 'stuck-delete', 'failed-builds', 'refused-key']) {
    await openLab(lab);
    await shot(`10-${lab}-text`);
    for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) await type(command);
    await page.waitForFunction(() => document.querySelectorAll('#objectives li:not(.met)').length === 0, null, { timeout: 60_000 });
    await page.waitForTimeout(1500);
    await shot(`10-${lab}`);
    assert.equal(await overflow(), 0);
  }

  // The commands of Placement, which come from another package.
  await openLab('ghost-allocations');
  await shot('10-ghost-allocations-text');
  for (const command of await page.locator('#solution [data-cause]:not([hidden]) .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li:not(.met)').length === 0, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('10-ghost-allocations');
  assert.equal(await overflow(), 0);

  // Several faults at once.
  await openLab('after-the-storm');
  await shot('11-after-the-storm-text');
  for (const command of await page.locator('#solution .command code').allTextContents()) await type(command);
  await page.waitForFunction(() => document.querySelectorAll('#objectives li:not(.met)').length === 0, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot('11-after-the-storm');
  assert.equal(await overflow(), 0);

  // Two accounts in the playground.
  await openLab('playground', '');
  await type('source admin-openrc');
  await type('openstack compute service list -c Host -c Status');
  await page.waitForTimeout(1500);
  await shot('12-playground');
  assert.equal(await overflow(), 0);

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
