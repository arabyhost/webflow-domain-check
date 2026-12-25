/*
 * What the facts about a domain mean for a Webflow site: a list of findings, each with its state ('bad', 'look', 'good'
 * or 'note'), the sentence that says it, and the records to add or to remove.
 *
 * The addresses are the ones Webflow lists for a custom domain since its move to Cloudflare in 2026.
 */
const Findings = (() => {
  'use strict';

  const WEBFLOW = { address: '198.202.211.1', ipv6: '2620:cb:2000::1', alias: 'cdn.webflow.com' };
  const RETIRED = { addresses: ['75.2.70.75', '99.83.190.102'], alias: /^proxy-ssl.*\.webflow\.com$/ };
  const ISSUERS = ['letsencrypt.org', 'pki.goog'];
  const DAY = 86400000;

  // https://www.cloudflare.com/ips-v4/
  const CLOUDFLARE = [
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
    '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13',
    '131.0.72.0/22',
  ];

  const MAIL = [
    [/(^|\.)(google|googlemail)\.com$/, 'Google Workspace'],
    [/\.(outlook\.com|mx\.microsoft)$/, 'Microsoft 365'],
    [/(^|\.)zoho(mail)?\.[a-z.]+$/, 'Zoho Mail'],
    [/\.secureserver\.net$/, 'GoDaddy'],
    [/\.icloud\.com$/, 'iCloud'],
    [/\.protonmail\.ch$/, 'Proton Mail'],
    [/\.titan\.email$/, 'Titan'],
    [/\.hostinger\.com$/, 'Hostinger'],
    [/\.(registrar-servers|privateemail)\.com$/, 'Namecheap'],
    [/\.messagingengine\.com$/, 'Fastmail'],
  ];

  const number = (address) => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

  function isCloudflare(address) {
    return CLOUDFLARE.some((range) => {
      const [first, bits] = range.split('/');
      const size = 2 ** (32 - bits);
      return Math.floor(number(address) / size) === Math.floor(number(first) / size);
    });
  }

  const add = (type, name, value) => ({ action: 'add', type, name, value });
  const remove = (type, name, value) => ({ action: 'remove', type, name, value });

  /** The domain itself, which holds an A record. */
  function rootFindings({ root: { addresses }, ipv6 }) {
    const right = add('A', '@', WEBFLOW.address);
    const others = addresses.filter((address) => address !== WEBFLOW.address);
    const strangers = ipv6.filter((address) => address !== WEBFLOW.ipv6);
    if (addresses.some(isCloudflare)) return [{ state: 'look', say: 'proxied', records: [right] }];

    const found = [];
    const removed = others.map((address) => remove('A', '@', address));
    if (!addresses.length) found.push({ state: 'bad', say: 'rootMissing', records: [right] });
    else if (!others.length) found.push({ state: 'good', say: 'rootRight' });
    else if (others.some((address) => RETIRED.addresses.includes(address))) found.push({ state: 'bad', say: 'retired', records: [...removed, right] });
    else if (addresses.length > others.length) found.push({ state: 'bad', say: 'rootMixed', records: removed });
    else found.push({ state: 'bad', say: 'rootElsewhere', records: [...removed, right] });
    if (strangers.length) found.push({ state: 'bad', say: 'ipv6', records: strangers.map((address) => remove('AAAA', '@', address)) });
    return found;
  }

  /** www or another name under the domain, which holds a CNAME record. */
  function aliasFindings(label, { alias, addresses }) {
    const values = { name: label };
    const right = add('CNAME', label, WEBFLOW.alias);
    const removed = alias ? [remove('CNAME', label, alias)] : addresses.map((address) => remove('A', label, address));
    if (alias === WEBFLOW.alias) return { state: 'good', say: 'aliasRight', values };
    if (!removed.length) return { state: 'bad', say: 'aliasMissing', values, records: [right] };
    if (alias && RETIRED.alias.test(alias)) return { state: 'bad', say: 'retired', records: [...removed, right] };
    if (!alias && addresses.some(isCloudflare)) return { state: 'look', say: 'aliasProxied', values, records: [right] };
    return { state: 'bad', say: 'aliasElsewhere', values, records: [...removed, right] };
  }

  /** CAA records name the companies that may issue a certificate. Without any, all of them may. */
  function certificateFindings({ caa }) {
    const allowed = caa.map((record) => /^\d+ issue "?([^";]*)/.exec(record)).filter(Boolean).map((parts) => parts[1].trim());
    if (!allowed.length) return [];
    const missing = ISSUERS.filter((issuer) => !allowed.includes(issuer));
    if (!missing.length) return [{ state: 'good', say: 'caaRight' }];
    return [{ state: 'bad', say: 'caa', records: missing.map((issuer) => add('CAA', '@', `0 issue "${issuer}"`)) }];
  }

  function siteFindings(facts) {
    const { name, zone } = facts;
    const found = name === zone ? [...rootFindings(facts), aliasFindings('www', facts.www)] : [aliasFindings(name.slice(0, -zone.length - 1), facts.root)];
    return [...found, ...certificateFindings(facts), facts.verification ? { state: 'good', say: 'verified' } : { state: 'note', say: 'unverified' }];
  }

  function mailFindings({ mail, spf, dmarc }) {
    if (!mail.length) return [{ state: 'note', say: 'noMail' }];
    const known = MAIL.find(([host]) => host.test(mail[0]));
    const found = [{ state: 'good', say: 'mailGoes', values: { service: known ? known[1] : mail[0] } }];
    if (spf.length === 1) found.push({ state: 'good', say: 'spf' });
    else if (spf.length) found.push({ state: 'bad', say: 'spfMany', values: { n: spf.length }, records: spf.map((text) => ({ action: 'join', type: 'TXT', name: '@', value: text })) });
    else found.push({ state: 'look', say: 'spfMissing' });
    if (dmarc.length) found.push({ state: 'good', say: 'dmarc' });
    else found.push({ state: 'look', say: 'dmarcMissing', records: [add('TXT', '_dmarc', 'v=DMARC1; p=none')] });
    return found;
  }

  function nameFindings({ name, registered }, now) {
    const { state, ends, registrar } = registered;
    if (state === 'closed') return [{ state: 'note', say: 'closed', values: { ending: `.${name.split('.').pop()}` } }];
    if (state !== 'known') return [{ state: 'note', say: 'silent' }];
    const found = [];
    const days = ends ? Math.floor((Date.parse(ends) - now) / DAY) : null;
    if (registered.redemption) found.push({ state: 'bad', say: 'redemption' });
    else if (registered.hold) found.push({ state: 'bad', say: 'hold' });
    if (days !== null && days < 0) found.push({ state: 'bad', say: 'ended', values: { date: new Date(ends), days } });
    else if (days !== null) found.push({ state: days <= 30 ? 'look' : 'good', say: 'ends', values: { date: new Date(ends), days } });
    if (registrar) found.push({ state: 'note', say: 'registrar', values: { registrar } });
    return found;
  }

  /** The findings of each part of the panel, in the order in which they are shown. */
  function from(facts, now = Date.now()) {
    if (!facts.zone) {
      if (facts.registered.state === 'free') return { site: [{ state: 'bad', say: 'free' }] };
      return { site: [{ state: 'bad', say: 'noZone' }], name: nameFindings(facts, now) };
    }
    return { site: siteFindings(facts), mail: mailFindings(facts), name: nameFindings(facts, now) };
  }

  return { from };
})();
