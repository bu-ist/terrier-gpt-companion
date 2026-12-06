/**
 * Picks one CTS site card for the page the analyst is already reading.
 *
 * The books stay in a local catalog (Ask CTS OneNote export, built on this Mac).
 * This module only matches and trims. It never reads the filesystem, and it
 * never invents a printer, a drive, or a contact that the catalog does not list.
 *
 * The menu-bar app's `SiteCard.swift` has to produce the same title, detail,
 * and body. `tools/fixtures/site-card.json` is the contract.
 */

const SCORE_MIN = 12;
const AMBIGUOUS_GAP = 4;
const PAGE_LIMIT = 20_000;

/** Codes that show up in ordinary ticket text. A hostname prefix can still match. */
const STOP = new Set([
  'INC', 'RITM', 'SCTASK', 'CHG', 'PRB', 'KB', 'HIPAA', 'CTS', 'IST', 'BU',
  'PR', 'HR', 'IT', 'AD', 'OS', 'PC', 'IP', 'ID', 'OK', 'AM', 'PM', 'PDF',
  'USB', 'NAS', 'VPN', 'SSO', 'MAC', 'WIN',
]);

const STOPWORDS = new Set(
  'about,after,again,being,could,every,first,from,have,here,issue,need,please,problem,should,thanks,their,there,these,thing,ticket,update,user,using,which,while,with,would,working,client,computer,windows,machine,device'
    .split(','),
);

const SECRET_HEADING = /password|passcode|passwd|credential|secret|\bpin\b|vault/i;

function escapeReg(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function yesNo(value) {
  return value ? 'yes' : 'no';
}

function codesOf(site) {
  const listed = Array.isArray(site.codes) && site.codes.length ? site.codes : [site.code];
  return listed.map((code) => String(code || '').trim()).filter((code) => code.length >= 2);
}

function scoreSite(site, text) {
  let score = 0;
  for (const code of codesOf(site)) {
    const upper = code.toUpperCase();
    if (new RegExp(`(?<![A-Za-z0-9])${escapeReg(code)}-`, 'i').test(text)) {
      score += 20;
      continue;
    }
    if (STOP.has(upper)) continue;
    const hits = [...text.matchAll(new RegExp(`(?<![A-Za-z0-9])${escapeReg(code)}(?![A-Za-z0-9])`, 'gi'))]
      .map((match) => match[0]);
    if (!hits.length) continue;
    const allCaps = hits.some((hit) => hit === hit.toUpperCase() && /[A-Z]/.test(hit));
    if (code.length >= 4 || (code.length === 3 && allCaps)) score += 12;
    else if (code.length === 3) score += 4;
    else if (allCaps) score += 6;
  }
  const phrases = [site.title, ...(site.aliases || [])]
    .map((phrase) => String(phrase || '').trim())
    .filter((phrase) => phrase.length >= 12);
  const lower = text.toLowerCase();
  if (phrases.some((phrase) => lower.includes(phrase.toLowerCase()))) score += 15;
  return score;
}

/** One row per site code. Several matrix rows for LAW are still one site. */
function collapse(ranked) {
  const byCode = new Map();
  for (const item of ranked) {
    const code = String(item.site.code || '');
    const prev = byCode.get(code);
    if (!prev) {
      byCode.set(code, item);
      continue;
    }
    const better = (item.site.hasPage && !prev.site.hasPage)
      || (Boolean(item.site.hasPage) === Boolean(prev.site.hasPage) && item.score > prev.score);
    if (better) byCode.set(code, item);
  }
  return [...byCode.values()]
    .sort((a, b) => b.score - a.score || String(a.site.code).localeCompare(String(b.site.code)));
}

function pageWords(text) {
  const found = text.toLowerCase().match(/[a-z][a-z0-9]{4,}/g) || [];
  return [...new Set(found.filter((word) => !STOPWORDS.has(word)))];
}

function sectionScore(section, words, code) {
  const heading = String(section.heading || '');
  if (SECRET_HEADING.test(heading)) return 0;
  const blob = `${heading} ${section.text || ''}`.toLowerCase();
  const headingWords = heading.toLowerCase().match(/[a-z][a-z0-9]{4,}/g) || [];
  let score = 0;
  let headingHit = false;
  for (const word of words) {
    const inBlob = blob.includes(word);
    const inHeading = heading.toLowerCase().includes(word)
      || (word.length >= 5 && headingWords.some((item) => item.startsWith(word)));
    if (inBlob) score += 1;
    else if (inHeading) score += 2;
    if (inHeading) headingHit = true;
  }
  if (!(score >= 2 || (score >= 1 && headingHit))) return 0;
  if (code && heading.toLowerCase().includes(String(code).toLowerCase())) score += 3;
  return score;
}

function matchingSections(site, text) {
  const words = pageWords(text);
  return (site.sections || [])
    .map((section) => ({ section, score: sectionScore(section, words, site.code) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || String(a.section.heading).localeCompare(String(b.section.heading)))
    .slice(0, 2)
    .map((item) => item.section);
}

function whoBlock(site) {
  const lines = ['Who supports this site', `Site: ${site.title}`];
  if (site.clientRep) lines.push(`Client rep: ${site.clientRep}`);
  if (site.pr) lines.push(`CTS primary (PR): ${site.pr}`);
  if (site.secondary) lines.push(`Secondary: ${site.secondary}`);
  lines.push(`HIPAA: ${yesNo(site.hipaa)}`);
  lines.push(`Confirmed: ${yesNo(site.confirmed)}`);
  return lines.join('\n');
}

function pageBody(site, sections) {
  const lines = [
    `Site card for ${site.code}. Exported ${site.exported || 'an unknown date'} from ${site.file}.`,
    `HIPAA: ${yesNo(site.hipaa)}. Confirmed: ${yesNo(site.confirmed)}.`,
    'Cite this file. If a fact is not written below, say it is not in the CTS site page.',
    '',
    whoBlock(site),
  ];
  if (sections.length) {
    lines.push('', 'Notes from the page that match this ticket:');
    for (const section of sections) {
      lines.push('', `## ${section.heading}`, String(section.text || '').trim());
    }
  } else {
    lines.push('', "No section of this page mentions the ticket's printers, drives, or equipment. Do not invent them.");
  }
  return lines.join('\n');
}

function siteLabel(site) {
  const code = String(site.code || '');
  const title = String(site.title || code);
  if (!code || title === code || title.includes(`(${code})`)) return title;
  return `${title} (${code})`;
}

function missingBody(site, built) {
  const when = built ? `, as of the last sync on ${built}` : '';
  const lines = [
    `${siteLabel(site)} has no Site Info page in the CTS books${when}.`,
    site.pr ? `Ask the PR: ${site.pr}.` : 'Ask the site PR.',
    'Do not invent printers, drives, groups, or contacts.',
  ];
  if (site.gaps) lines.push(`Gaps: ${site.gaps}`);
  return lines.join('\n');
}

function ambiguousBody(sites) {
  const lines = [
    'This page names more than one CTS site. Turn this on only to show the list. Do not treat either page as the one this ticket is about until the site is clear.',
    '',
  ];
  for (const site of sites) {
    const page = site.hasPage
      ? `page exported ${site.exported || 'an unknown date'}`
      : 'no Site Info page';
    lines.push(`- ${site.code} · ${site.pr || 'no PR'} · ${page}`);
  }
  return lines.join('\n');
}

/**
 * The capture to offer for this page, or null when no site clears the bar.
 * `enabled` is always false: the analyst turns the chip on.
 */
export function buildSiteCapture(catalog, pageText) {
  const sites = catalog?.sites;
  if (!Array.isArray(sites) || !sites.length) return null;
  const text = String(pageText || '').slice(0, PAGE_LIMIT);
  if (!text.trim()) return null;
  const ranked = collapse(sites
    .map((site) => ({ site, score: scoreSite(site, text) }))
    .filter((item) => item.score >= SCORE_MIN));
  if (!ranked.length) return null;
  const close = ranked.filter((item) => ranked[0].score - item.score <= AMBIGUOUS_GAP);
  if (close.length > 1) {
    const chosen = close.map((item) => item.site);
    return {
      source: 'site',
      title: `${chosen.length} sites`,
      detail: chosen.map((site) => site.code).join(' or '),
      url: null,
      body: ambiguousBody(chosen),
      enabled: false,
    };
  }
  const site = ranked[0].site;
  if (!site.hasPage) {
    return {
      source: 'site',
      title: `${site.code} · no page`,
      detail: site.pr ? `Ask ${site.pr}` : 'Ask the site PR',
      url: null,
      body: missingBody(site, catalog.built || ''),
      enabled: false,
    };
  }
  return {
    source: 'site',
    title: site.code,
    detail: `HIPAA ${yesNo(site.hipaa)} · ${site.pr || 'no PR'}`,
    url: null,
    body: pageBody(site, matchingSections(site, text)),
    enabled: false,
  };
}
