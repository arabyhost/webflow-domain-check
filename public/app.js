/*
 * ArabyHost Domain Check: reads the public records of a domain and says what keeps a Webflow site, its certificate or
 * its email from working on it, with the records to add or to remove. It changes nothing on the site.
 */
(() => {
  'use strict';

  const KEPT_LANGUAGE = 'arabyhost-domain-check-language';
  const PARTS = ['site', 'mail', 'name'];
  const STAGING = /\.webflow\.io$/;

  const $ = (id) => document.getElementById(id);
  let language = 'en';
  let shown = null;

  // ---------------------------------------------------------------- words

  /** A Latin name, address or number inside an Arabic sentence keeps its own direction. */
  const apart = (value) => `\u2068${value}\u2069`;

  /** A sentence of the panel, with its {places} filled in. */
  function say(key, values = {}) {
    return WORDS[language][key].replace(/\{(\w+)\}/g, (whole, name) => (name in values ? written(name, values[name]) : whole));
  }

  function written(name, value) {
    const locale = { en: 'en-GB', ar: 'ar-EG-u-nu-latn' }[language];
    if (name === 'date') return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(value);
    if (name === 'days') return new Intl.RelativeTimeFormat(locale).format(value, 'day');
    return apart(value);
  }

  function keptLanguage() {
    try {
      const kept = window.localStorage.getItem(KEPT_LANGUAGE);
      if (kept in WORDS) return kept;
    } catch (error) {
      // the browser may refuse storage inside a frame: the panel then follows the browser's language
    }
    return navigator.language.startsWith('ar') ? 'ar' : 'en';
  }

  function setLanguage(next) {
    language = next;
    try {
      window.localStorage.setItem(KEPT_LANGUAGE, next);
    } catch (error) {
      // see keptLanguage()
    }
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-say]').forEach((node) => {
      node.textContent = say(node.dataset.say);
    });
    $('language').textContent = say('other');
    $('language').lang = next === 'ar' ? 'en' : 'ar';
    $('note').textContent = '';
    if (shown) show(shown);
  }

  // ---------------------------------------------------------------- the result

  function make(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  }

  function recordLine({ action, type, name, value }) {
    const cell = (key, text) => make('div', '', make('dt', '', say(key)), make('dd', '', text));
    return make('li', action, make('b', '', say(action)), make('dl', '', cell('type', type), cell('host', name), cell('value', value)));
  }

  function findingLine({ state, say: key, values, records = [] }) {
    const line = make('li', state, make('b', 'state', say(state)), make('p', '', say(key, values)));
    if (records.length) line.append(make('ul', 'records', ...records.map(recordLine)));
    return line;
  }

  function show(findings) {
    shown = findings;
    const count = (wanted) => Object.values(findings).flat().filter(({ state }) => state === wanted).length;
    const summary = [['toFix', count('bad')], ['toLook', count('look')]].filter(([, n]) => n).map(([key, n]) => say(key, { n })).join(' ');
    const parts = PARTS.filter((part) => findings[part]);
    $('result').replaceChildren(
      make('p', 'summary', summary || say('allRight')),
      ...parts.map((part) => make('section', '', make('h2', '', say(part)), make('ul', 'findings', ...findings[part].map(findingLine)))),
    );
  }

  function clear() {
    shown = null;
    $('result').replaceChildren();
  }

  async function check(event) {
    event.preventDefault();
    clear();
    const name = Facts.clean($('domain').value);
    $('domain').setAttribute('aria-invalid', String(!name));
    if (!name) {
      $('note').textContent = say('notADomain');
      $('domain').focus();
      return;
    }
    $('note').textContent = say('checking');
    $('check').disabled = true;
    try {
      show(Findings.from(await Facts.about(name)));
      $('note').textContent = '';
    } catch (error) {
      $('note').textContent = say('failed');
    } finally {
      $('check').disabled = false;
    }
  }

  // ---------------------------------------------------------------- Webflow

  /** Offers the site's own domains, and writes the first of them unless the designer has begun to type. */
  async function offerDomains() {
    const { domains } = await webflow.getSiteInfo();
    const names = domains.map(({ url }) => Facts.clean(url)).filter((name) => name && !STAGING.test(name));
    $('domains').replaceChildren(...[...new Set(names)].map((name) => new Option(name)));
    if (names.length && !$('domain').value) [$('domain').value] = names;
  }

  $('ask').addEventListener('submit', check);
  $('language').addEventListener('click', () => setLanguage(language === 'ar' ? 'en' : 'ar'));

  setLanguage(keptLanguage());
  webflow.setExtensionSize({ width: 360, height: 560 });
  offerDomains();
})();
