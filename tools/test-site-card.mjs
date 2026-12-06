#!/usr/bin/env node
/**
 * Site-card matching. The fixture is the contract with SiteCard.swift.
 *
 *     node tools/test-site-card.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { buildSiteCapture } = await import(pathToFileURL(join(ROOT, 'lib/site-card.js')).href);
const { makeCapture, compose } = await import(pathToFileURL(join(ROOT, 'lib/prompt.js')).href);

const fixture = JSON.parse(readFileSync(join(ROOT, 'tools/fixtures/site-card.json'), 'utf8'));

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures += 1;
}

for (const item of fixture.cases) {
  const card = buildSiteCapture(fixture.catalog, item.text);
  if (item.title == null) {
    check(item.name, card == null);
    continue;
  }
  check(`${item.name} title`, card?.title === item.title);
  check(`${item.name} detail`, card?.detail === item.detail);
  check(`${item.name} body`, card?.body === item.body);
  check(`${item.name} starts off`, card?.enabled === false && card?.source === 'site' && card?.url == null);
  for (const absent of item.absent || []) {
    check(`${item.name} leaves out ${absent}`, !card?.body?.includes(absent));
  }
}

const sample = buildSiteCapture(fixture.catalog, fixture.cases[0].text);
const capture = makeCapture({
  source: 'site',
  title: sample.title,
  detail: sample.detail,
  body: sample.body,
});
capture.enabled = false;
check('a switched-off site card is left out of the prompt', !compose('Reply', [capture]).includes('RKC-PRN-2'));
capture.enabled = true;
const prompt = compose('Reply', [capture]);
check('an enabled site card uses the Site header', prompt.includes('--- Site: RKC ---'));
check('an enabled site card has no URL line', !prompt.includes('Source:'));
check('an enabled site card carries the body', prompt.includes('Queue RKC-PRN-2 in the lobby.'));

const panel = readFileSync(join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
const worker = readFileSync(join(ROOT, 'service-worker.js'), 'utf8');
check('the panel asks for a site card', panel.includes("type: 'TG_SITE_CARD'"));
check('a refreshed card stays off until the analyst turns it on', panel.includes('previous?.body === card.body ? previous.enabled : false'));
check('the worker matches from the local catalog', worker.includes("op: 'site-catalog'") && worker.includes('buildSiteCapture'));

console.log(failures ? `\n${failures} failing.` : '\nAll site-card tests passed.');
process.exit(failures ? 1 : 0);
