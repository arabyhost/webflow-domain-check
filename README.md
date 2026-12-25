# ArabyHost Domain Check

A Webflow Designer Extension that reads the public records of a domain and says, in plain words, what keeps a Webflow
site, its certificate or its email from working on it:

- **Website**: whether the domain and `www` lead to Webflow, a second address or an AAAA record that sends some visitors
  elsewhere, the addresses Webflow retired in January 2026, and CAA records that block the SSL certificate.
- **Email**: which service receives the email, so that nobody deletes its records while moving the site, and whether SPF
  and DMARC are there.
- **Registration**: when the domain expires and who it is registered with.

Every fault comes with the exact records to add and to remove. The panel speaks English and Arabic.

## What it asks, and whom

The designer's own browser asks [Google Public DNS](https://developers.google.com/speed/public-dns/docs/doh) for the
records and the registry of the domain's ending for the dates (over
[RDAP](https://about.rdap.org/)). There is no account, no key and no server of ours in between, and nothing is asked
before you press the button. The app changes nothing on the site.

## The files

| File | What it does |
| --- | --- |
| `public/index.html`, `app.css`, `app.js` | The panel. Colours come from the Designer's own variables. |
| `public/facts.js` | Asks the DNS and the registry. |
| `public/findings.js` | Decides what the answers mean, and which records to add or remove. |
| `public/words.js` | Every word of the panel in both languages. |
| `public/registries.js` | Which registry answers for which ending, made from IANA's list by `tools/registries.py`. |

There is no build step. `npm run bundle` packs `public/` as it is into `bundle.zip`.

## Working on it

```sh
npm install
npx playwright install chromium
npm test          # drives the panel in a browser with stand-ins for the Designer, the DNS and the registries
npm run serve     # serves the app to the Designer on port 1337
```

## Limits

- The registries of some country endings, `.eg` and `.sa` among them, do not publish dates. The records are read all the
  same.
- Behind Cloudflare's proxy the real address of a site cannot be seen from outside. The panel says so instead of guessing.
- A change in the DNS can take some hours to reach everybody, so a record you have just corrected may still look wrong.

## Licence

MIT. Made by [ArabyHost](https://arabyhost.com/en/), a web host and domain seller for Egypt and the Arab world. Webflow is
a trademark of Webflow, Inc., which has no part in this app. Questions:
[open an issue](https://github.com/arabyhost/webflow-domain-check/issues) or write to support@arabyhost.com.
