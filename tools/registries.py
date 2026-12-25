"""Writes public/registries.js: which public registry server answers for which domain ending, from IANA's own list."""
import collections
import json
import pathlib
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent.parent
with urllib.request.urlopen('https://data.iana.org/rdap/dns.json', timeout=30) as answer:
    listed = json.load(answer)

servers = collections.OrderedDict()
for endings, addresses in listed['services']:
    secure = [a for a in addresses if a.startswith('https://')]
    if secure:
        servers.setdefault(secure[0].rstrip('/') + '/', []).extend(sorted(endings))
text = ',\n'.join('  %s: %s' % (json.dumps(s), json.dumps(' '.join(sorted(e)), ensure_ascii=False)) for s, e in sorted(servers.items()))
(HERE / 'public/registries.js').write_text(
    '/* IANA, %s: https://data.iana.org/rdap/dns.json */\nconst REGISTRIES = {\n%s\n};\n' % (listed['publication'][:10], text), encoding='utf-8')
print('%d servers, %d endings' % (len(servers), sum(len(e) for e in servers.values())))
