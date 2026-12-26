/*
 * Drives the panel in a real browser, with a stand-in for the Designer, for the DNS and for the registries. Set CHROME
 * to use a browser that is installed.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
const THEME = `:root{--background1:#292929;--background2:#333;--backgroundInput:rgba(0,0,0,.22);--text1:#fff;--text2:rgba(255,255,255,.67);
--border1:rgba(255,255,255,.13);--blueBorder:#007df0;--redBorder:#e42f3a;--redText:#ff9c9c;--orangeText:#ffbc86;--greenText:#79e09c;
--actionPrimaryBackground:#006acc;--actionPrimaryBackgroundHover:#187cd9;--actionPrimaryText:#fff}`;
const DESIGNER = `window.webflow = {
  setExtensionSize: async () => null,
  getSiteInfo: async () => ({ domains: (window.name || 'shop-example.webflow.io').split(',').map((url) => ({ url })) }),
};`;
const TYPES = { A: 1, CNAME: 5, SOA: 6, MX: 15, TXT: 16, AAAA: 28, CAA: 257 };

// ---------------------------------------------------------------- the DNS and the registries, as they answer

const GOOGLE_MAIL = {
  MX: ['5 alt1.aspmx.l.google.com.', '1 aspmx.l.google.com.'],
  TXT: ['"v=spf1 include:_spf.google.com ~all"', 'google-site-verification=x'],
};
const RIGHT = {
  '': { A: ['198.202.211.1'], ...GOOGLE_MAIL },
  www: { CNAME: ['cdn.webflow.com.'], A: ['198.202.211.1'] },
  _webflow: { TXT: ['one-time-verification=abc'] },
  _dmarc: { TXT: ['v=DMARC1; p=reject'] },
};
const ZONES = {
  'right-example.com': RIGHT,
  'elsewhere-example.net': {
    '': { A: ['192.0.2.7'], AAAA: ['2001:db8::7'], TXT: ['v=spf1 a ~all', '"v=spf1 mx " "~all"'], MX: ['0 mail.elsewhere-example.net.'], CAA: ['0 issue "letsencrypt.org"', '0 iodef "mailto:a@example.com"'] },
    www: { CNAME: ['stores.example-shop.com.'], A: ['192.0.2.8'] },
  },
  'retired-example.org': { '': { A: ['75.2.70.75', '99.83.190.102'] }, www: { CNAME: ['proxy-ssl.webflow.com.'], A: ['192.0.2.9'] } },
  'mixed-example.com': { ...RIGHT, '': { ...RIGHT[''], A: ['198.202.211.1', '192.0.2.7'], CAA: ['0 issue "letsencrypt.org"', '0 issue "pki.goog; cansignhttpexchanges=yes"'] } },
  'proxied-example.com': { '': { A: ['104.18.2.1'] }, www: { A: ['172.67.1.1'] } },
  'empty-example.com': { '': { MX: ['0 .'] } },
  'closed-example.eg': RIGHT,
};
const day = (days) => new Date(Date.now() + days * 86400000 + 3600000).toISOString();
const card = (ends, status = []) => ({
  status,
  events: [{ eventAction: 'expiration', eventDate: day(ends) }],
  entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Example Registrar, Inc.']]] }],
});
const REGISTRY = {
  'right-example.com': card(212),
  'elsewhere-example.net': card(11),
  'retired-example.org': card(-6),
  'mixed-example.com': card(300),
  'proxied-example.com': card(90),
  'empty-example.com': card(90),
  'held-example.com': card(300, ['client hold']),
};

function dns(name, type) {
  const zone = Object.keys(ZONES).find((known) => name === known || name.endsWith(`.${known}`));
  if (!zone) return { Status: 3 };
  if (type === 'SOA') return { Status: 0, Answer: name === zone ? [{ name: `${name}.`, type: 6, data: 'ns1.example.' }] : [] };
  const records = ZONES[zone][name.slice(0, -zone.length - 1)];
  if (!records) return { Status: 3 };
  const answer = (kind, owner) => (records[kind] || []).map((data) => ({ name: `${owner}.`, type: TYPES[kind], data }));
  return { Status: 0, Answer: [...answer('CNAME', name), ...answer(type, name)] };
}

// ---------------------------------------------------------------- the panel

let browser;
let page;
let errors;
let asked;

before(async () => {
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
});
after(() => browser.close());
beforeEach(() => open());

async function open({ locale = 'en-GB', domains = '', broken = false } = {}) {
  if (page) await page.context().close();
  const context = await browser.newContext({ viewport: { width: 360, height: 560 }, locale });
  page = await context.newPage();
  errors = [];
  asked = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(`window.name = ${JSON.stringify(domains)}`);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const send = (body, type = 'application/json', status = 200) => route.fulfill({ status, body, contentType: `${type}; charset=utf-8`, headers: { 'access-control-allow-origin': '*' } });
    if (url.host === 'panel.test') {
      if (url.pathname === '/') return send(`<!doctype html><meta charset="utf-8"><style>${THEME}</style><script>${DESIGNER}</script>${read('index.html')}`, 'text/html');
      return send(read(url.pathname.slice(1)), url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
    }
    asked.push(url.host);
    if (broken) return route.abort();
    if (url.host === 'dns.google') return send(JSON.stringify(dns(url.searchParams.get('name'), url.searchParams.get('type'))));
    const found = REGISTRY[url.pathname.split('/').pop()];
    return found ? send(JSON.stringify(found)) : send('{}', 'application/json', 404);
  });
  await page.goto('https://panel.test/');
}

async function check(domain) {
  await page.fill('#domain', domain);
  await page.click('#check');
  await page.waitForSelector('.summary');
}

const summary = () => page.textContent('.summary');
const finding = (text) => page.locator('.findings > li', { hasText: text });
const state = async (text) => (await finding(text).getAttribute('class'));
const records = (text) => finding(text).locator('.records > li').evaluateAll((lines) => lines.map((line) => [line.className, ...[...line.querySelectorAll('dd')].map((cell) => cell.textContent)].join(' ')));
const shot = async (name, fullPage = false) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });

test('a domain that is right', async () => {
  await check('https://www.Right-Example.com/about');
  await shot('right-en', true);
  assert.equal(await summary(), 'Nothing to fix.');
  assert.equal(await state('The domain leads to Webflow.'), 'good');
  assert.equal(await state('\u2068www\u2069 leads to Webflow.'), 'good');
  assert.equal(await state('Email goes to \u2068Google Workspace\u2069'), 'good');
  assert.equal(await state('One SPF record'), 'good');
  assert.equal(await state('There is a DMARC record'), 'good');
  assert.match(await finding('Registered until').textContent(), /in 212 days/);
  assert.match(await finding('Registered with').textContent(), /with \u2068Example Registrar, Inc\u2069\.$/);
  assert.deepEqual([...new Set(asked)].sort(), ['dns.google', 'rdap.verisign.com']);
  assert.deepEqual(errors, []);
});

test('a domain that still leads to another server', async () => {
  await check('elsewhere-example.net');
  await shot('elsewhere-en', true);
  assert.equal(await summary(), 'To fix: \u20685\u2069. To look at: \u20682\u2069.');
  assert.deepEqual(await records('The domain leads to another server.'), ['remove A @ 192.0.2.7', 'add A @ 198.202.211.1']);
  assert.deepEqual(await records('IPv6'), ['remove AAAA @ 2001:db8::7']);
  assert.deepEqual(await records('\u2068www\u2069 leads to another server.'), ['remove CNAME www stores.example-shop.com', 'add CNAME www cdn.webflow.com']);
  assert.deepEqual(await records('CAA records'), ['add CAA @ 0 issue "pki.goog"']);
  assert.deepEqual(await records('SPF records'), ['join TXT @ v=spf1 a ~all', 'join TXT @ v=spf1 mx ~all']);
  assert.deepEqual(await records('No DMARC record'), ['add TXT _dmarc v=DMARC1; p=none']);
  assert.equal(await state('Registered until'), 'look');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
});

test('the addresses that Webflow has retired, on a name that has expired', async () => {
  await check('retired-example.org');
  assert.equal(await finding('retired').count(), 2);
  assert.deepEqual(await records('retired'), [
    'remove A @ 75.2.70.75', 'remove A @ 99.83.190.102', 'add A @ 198.202.211.1',
    'remove CNAME www proxy-ssl.webflow.com', 'add CNAME www cdn.webflow.com',
  ]);
  assert.match(await finding('ended on').textContent(), /6 days ago/);
});

test('a second address beside the right one', async () => {
  await check('mixed-example.com');
  assert.deepEqual(await records('to another server too'), ['remove A @ 192.0.2.7']);
  assert.equal(await state('CAA records allow'), 'good');
  assert.equal(await summary(), 'To fix: \u20681\u2069.');
});

test('a domain behind the proxy of Cloudflare', async () => {
  await check('proxied-example.com');
  assert.equal(await finding('Cloudflare').count(), 2);
  assert.equal(await summary(), 'To look at: \u20682\u2069.');
});

test('a domain with nothing on it, and a name under one', async () => {
  await check('empty-example.com');
  assert.deepEqual(await records('The domain leads nowhere'), ['add A @ 198.202.211.1']);
  assert.deepEqual(await records('\u2068www\u2069 leads nowhere'), ['add CNAME www cdn.webflow.com']);
  assert.equal(await state('No email service'), 'note');
  await check('shop.right-example.com');
  assert.deepEqual(await records('\u2068shop\u2069 leads nowhere'), ['add CNAME shop cdn.webflow.com']);
  assert.equal(await finding('www').count(), 0);
});

test('names without DNS, without a registration and without a public registry', async () => {
  await check('held-example.com');
  assert.equal(await state('no working DNS'), 'bad');
  assert.equal(await state('on hold'), 'bad');
  await check('nobody-has-this-example.com');
  assert.equal(await state('Nobody has registered'), 'bad');
  assert.equal(await page.locator('.findings > li').count(), 1);
  await check('closed-example.eg');
  assert.equal(await state('does not publish dates'), 'note');
});

test('what is not a domain, and a connection that fails', async () => {
  await page.click('#check');
  assert.equal(await page.textContent('#note'), 'Write a domain, such as example.com.');
  await page.fill('#domain', '<b>x</b>');
  await page.click('#check');
  assert.equal(await page.getAttribute('#domain', 'aria-invalid'), 'true');
  assert.deepEqual(asked, []);
  await open({ broken: true });
  await page.fill('#domain', 'right-example.com');
  await page.click('#check');
  await page.waitForFunction(() => document.querySelector('#note').textContent.startsWith('The DNS did not answer'));
  assert.equal(await page.isEnabled('#check'), true);
  assert.deepEqual(errors, []);
});

test("the site's own domains are offered, and nothing is asked before the click", async () => {
  await open({ domains: 'shop-example.webflow.io,www.right-example.com,right-example.com,mixed-example.com' });
  await page.waitForFunction(() => document.querySelector('#domain').value === 'right-example.com');
  assert.deepEqual(await page.locator('#domains option').evaluateAll((options) => options.map(({ value }) => value)), ['right-example.com', 'mixed-example.com']);
  assert.deepEqual(asked, []);
});

test('Arabic, from the browser and from the switch', async () => {
  await open({ locale: 'ar-EG' });
  assert.equal(await page.getAttribute('html', 'dir'), 'rtl');
  await check('elsewhere-example.net');
  await shot('elsewhere-ar', true);
  assert.match(await page.locator('.findings').last().textContent(), /خلال 11 يومًا/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  await page.click('#language');
  assert.equal(await summary(), 'To fix: \u20685\u2069. To look at: \u20682\u2069.');
  assert.deepEqual(errors, []);
});

test('both languages have the same words, and every finding has its sentence', async () => {
  const [en, ar] = await page.evaluate(() => ['en', 'ar'].map((code) => Object.keys(WORDS[code])));
  assert.deepEqual(en, ar);
  const said = [...read('findings.js').matchAll(/say: '(\w+)'/g)].map(([, key]) => key);
  assert.deepEqual(said.filter((key) => !en.includes(key)), []);
});
