/*
 * What is publicly known about a domain: its records from Google's public DNS, and its dates from the registry of its
 * ending. Both are asked straight from the designer's own browser; nothing goes to a server of ours.
 */
const Facts = (() => {
  'use strict';

  const TYPES = { A: 1, CNAME: 5, SOA: 6, MX: 15, TXT: 16, AAAA: 28, CAA: 257 };
  const NO_SUCH_NAME = 3;

  const registryOf = new Map();
  Object.entries(REGISTRIES).forEach(([server, endings]) => endings.split(' ').forEach((ending) => registryOf.set(ending, server)));

  /** The bare name in what somebody typed or pasted, or '' when there is none. Arabic and other names become xn--… */
  function clean(typed) {
    const text = typed.trim().toLowerCase();
    let name;
    try {
      name = new URL(/^[a-z]+:\/\//.test(text) ? text : `https://${text}`).hostname;
    } catch (error) {
      return '';
    }
    name = name.replace(/\.$/, '').replace(/^www\./, '');
    return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(name) ? name : '';
  }

  /** The JSON at an address, or null when there is nothing at it. */
  async function json(address) {
    const answer = await fetch(address, { signal: AbortSignal.timeout(12000), referrerPolicy: 'no-referrer' });
    if (answer.status === 404) return null;
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return answer.json();
  }

  const undotted = (name) => name.toLowerCase().replace(/\.$/, '');

  /** The answer of the DNS for a name: its records, with any CNAME that led to them, and whether the name exists. */
  async function dns(name, type) {
    const answer = await json(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`);
    const records = (answer.Answer || []).map((record) => ({ ...record, name: undotted(record.name) }));
    return {
      exists: answer.Status !== NO_SUCH_NAME,
      records,
      values: records.filter((record) => record.type === TYPES[type]).map((record) => record.data),
    };
  }

  /** The names from a full one up to its second level: shop.example.com, example.com. */
  function parents(name) {
    const labels = name.split('.');
    return labels.slice(0, -1).map((label, at) => labels.slice(at).join('.'));
  }

  /** The domain whose records a name belongs to: example.com for shop.example.com. Null when no DNS knows the name. */
  async function zoneOf(name) {
    for (const part of parents(name)) {
      const { records } = await dns(part, 'SOA');
      if (records.some((record) => record.type === TYPES.SOA && record.name === part)) return part;
    }
    return null;
  }

  /** Where a name leads: the CNAME it has, if any, and the addresses at the end. */
  async function target(name) {
    const { records, values } = await dns(name, 'A');
    const alias = records.find((record) => record.type === TYPES.CNAME && record.name === name);
    return { alias: alias ? undotted(alias.data) : null, addresses: values };
  }

  /** What the registry says: 'known' with the dates, 'free', 'closed' (it answers nobody) or 'silent' (not now). */
  async function registration(name) {
    const server = registryOf.get(name.split('.').pop());
    if (!server) return { state: 'closed' };
    try {
      for (const part of parents(name)) {
        const found = await json(`${server}domain/${part}`);
        if (found && !found.errorCode) return details(found);
      }
    } catch (error) {
      return { state: 'silent' };
    }
    return { state: 'free' };
  }

  function details({ events = [], entities = [], status = [] }) {
    const date = (action) => (events.find((event) => event.eventAction === action) || {}).eventDate || null;
    const registrar = entities.find(({ roles = [] }) => roles.includes('registrar'));
    const name = registrar && registrar.vcardArray && registrar.vcardArray[1].find(([field]) => field === 'fn');
    return {
      state: 'known',
      ends: date('expiration'),
      // the sentence that names it ends with a stop of its own
      registrar: name ? name[3].trim().replace(/\.$/, '') : '',
      hold: status.some((text) => /hold/i.test(text)),
      redemption: status.some((text) => /redemption|pending delete/i.test(text)),
    };
  }

  const unquoted = (text) => text.replace(/^"|"$/g, '').replace(/"\s*"/g, '');

  async function texts(name, start) {
    const { values } = await dns(name, 'TXT');
    return values.map(unquoted).filter((text) => text.toLowerCase().startsWith(start));
  }

  /** Everything the panel needs to know about a clean name. */
  async function about(name) {
    const [zone, registered] = await Promise.all([zoneOf(name), registration(name)]);
    if (!zone) return { name, zone, registered };
    const [root, www, ipv6, caa, verification, mx, spf, dmarc] = await Promise.all([
      target(name),
      name === zone ? target(`www.${name}`) : null,
      dns(name, 'AAAA'),
      dns(zone, 'CAA'),
      texts(`_webflow.${zone}`, 'one-time-verification='),
      dns(zone, 'MX'),
      texts(zone, 'v=spf1'),
      texts(`_dmarc.${zone}`, 'v=dmarc1'),
    ]);
    return {
      name,
      zone,
      registered,
      root,
      www,
      ipv6: ipv6.values,
      caa: caa.values,
      verification: verification.length > 0,
      // the lowest number is asked first; "0 ." means that the domain takes no email
      mail: mx.values.map((record) => record.split(' ')).sort((a, b) => a[0] - b[0]).map(([, host]) => undotted(host)).filter(Boolean),
      spf,
      dmarc,
    };
  }

  return { clean, about };
})();
