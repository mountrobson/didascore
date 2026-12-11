// Fetch Opta Power Rankings (The Analyst) at build time and write the top 50
// men's clubs to public/data/opta-power-rankings.json.
//
// The Analyst publishes no JSON API: its Power Rankings page is a static app
// that embeds the whole dataset in its JS bundle as JSON.parse(`[...]`), and the
// site sends no CORS header, so the browser can't read it. We extract it here,
// once per build (daily cron), with sequential requests and a polite UA.
//
// On any failure we keep the last good data: first the copy already deployed on
// the live site (FALLBACK_URL), then whatever file is on disk. Never exits
// non-zero, so a hiccup at Opta can't block a deploy.
//
// Usage: node scripts/fetch-opta.mjs [--check]   (--check: print, don't write)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const BASE = process.env.OPTA_BASE || 'https://dataviz.theanalyst.com/opta-power-rankings/';
const OUT = new URL('../public/data/opta-power-rankings.json', import.meta.url);
const FALLBACK_URL = process.env.FALLBACK_URL || 'https://mountrobson.github.io/didascore/data/opta-power-rankings.json';
const TOP = 50;
const CHECK = process.argv.includes('--check');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const warn = (msg) => console.log(`::warning title=Opta Power Rankings::${msg}`);

async function get(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA, accept: '*/*' }, signal: AbortSignal.timeout(60_000) });
      if (res.ok) return await res.text();
      last = new Error(`HTTP ${res.status} for ${url}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = e;
    }
    await sleep(2000 * 2 ** i);
  }
  throw last;
}

// Every JSON.parse(`[...]`) array in a bundle. The text sits in a JS template
// literal, so first undo its escapes the way JS would (\\ -> \, \` -> `);
// if that fails, fall back to only collapsing the double-escaped quotes that
// some competition names carry.
const cook = (raw) => raw.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, c) => {
  if (c[0] === 'u' && c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
  if (c[0] === 'x' && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
  return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[c] ?? c;
});
function blobs(js) {
  const out = [];
  for (const m of js.matchAll(/JSON\.parse\(`([^`\\]*(?:\\[\s\S][^`\\]*)*)`\)/g)) {
    if (!m[1].trimStart().startsWith('[')) continue;
    for (const text of [cook(m[1]), m[1].replaceAll('\\\\"', '\\"')]) {
      try {
        const arr = JSON.parse(text);
        if (Array.isArray(arr)) {
          out.push(arr);
          break;
        }
      } catch {
        /* try the next reading */
      }
    }
  }
  return out;
}

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

function toTeam(e) {
  const rank = num(e.currentGlobalRank) ?? num(e.rank);
  return {
    rank,
    prev: num(e.lastWeekGlobalRank),
    // optaId (numeric) is what Opta's badge CDN keys on; contestantId is the newer GUID.
    id: String(e.optaId ?? e.contestantId ?? ''),
    name: e.contestantName || e.contestantClubName || e.team,
    short: e.contestantShortName || e.contestantName,
    rating: num(e.currentRating) ?? num(e.rating),
    league: e.league || e.domesticLeagueName || undefined,
    country: e.country || e.countryName || undefined,
  };
}

async function scrape() {
  // index.js has held the data so far; if the app is ever split into chunks,
  // also scan the scripts the page loads. One request at a time.
  const urls = [new URL('index.js', BASE).href];
  try {
    const html = await get(BASE);
    for (const m of html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+\.js[^"]*)"/g)) {
      const u = new URL(m[1], BASE).href;
      if (!urls.includes(u)) urls.push(u);
    }
  } catch (e) {
    console.log('page fetch failed, trying index.js only:', e.message);
  }

  let best;
  for (const u of urls) {
    let js;
    try {
      js = await get(u);
    } catch (e) {
      console.log('skip', u, e.message);
      continue;
    }
    for (const arr of blobs(js)) {
      const ok = arr.length > 100 && arr[0] && typeof arr[0] === 'object' && 'contestantName' in arr[0] && ('currentRating' in arr[0] || 'rank' in arr[0]);
      // The men's table is by far the biggest (thousands of clubs; women's is a few hundred).
      if (ok && (!best || arr.length > best.length)) best = arr;
    }
    if (best) break;
    await sleep(1000);
  }
  if (!best) throw new Error('no rankings table found in the Opta bundle (did the page change?)');
  raw = best;
  console.log(`found ${best.length} clubs; fields: ${Object.keys(best[0]).join(', ')}`);

  const all = best.map(toTeam).filter((t) => t.name && t.rank > 0 && t.rating > 0).sort((a, b) => a.rank - b.rank);
  if (all.length < TOP) throw new Error(`only ${all.length} usable rows`);
  const barca = all.find((t) => /^(FC )?Barcelona$/i.test(t.name) || /^Barcelona$/i.test(t.short ?? ''));
  return {
    updated: new Date().toISOString(),
    source: 'Opta Power Rankings, The Analyst',
    sourceUrl: 'https://theanalyst.com/articles/who-are-the-best-football-team-in-the-world-opta-power-rankings',
    total: all.length,
    teams: all.slice(0, TOP),
    ...(barca && barca.rank > TOP ? { extra: [barca] } : {}),
  };
}

function valid(d) {
  return d && Array.isArray(d.teams) && d.teams.length >= TOP && d.teams.every((t) => t.name && t.rank > 0 && t.rating > 0);
}

let data;
let raw = [];
try {
  data = await scrape();
} catch (e) {
  warn(`fetch failed (${e.message}); keeping last good data`);
}

if (CHECK) {
  if (!data) process.exit(0);
  for (const t of data.teams.slice(0, 15)) console.log(String(t.rank).padStart(3), t.rating.toFixed(1), t.name, '|', t.short, '|', t.league ?? '', '|', t.country ?? '', '| last week', t.prev ?? '-');
  if (process.env.OPTA_DEBUG) {
    for (const e of raw.slice(0, 3)) console.log(JSON.stringify(e).slice(0, 1500));
    for (const id of [raw[0].contestantId, raw[0].optaId, raw[2].optaId, raw[4].optaId, 'zzzz999999']) {
      const u = `https://omo.akamai.opta.net/image.php?secure=true&h=omo.akamai.opta.net&sport=football&entity=team&description=badges&dimensions=65&id=${id}`;
      const r = await fetch(u).catch((e) => ({ status: e.message, headers: new Map() }));
      console.log('badge', id, r.status, r.headers.get('content-type'), r.headers.get('content-length'), r.headers.get('etag'), r.headers.get('last-modified'));
    }
  }
  process.exit(0);
}

if (!valid(data)) {
  try {
    const live = JSON.parse(await get(FALLBACK_URL, 2));
    if (valid(live)) {
      data = live;
      console.log(`using the deployed copy from ${live.updated}`);
    }
  } catch (e) {
    console.log('no deployed copy:', e.message);
  }
}
if (!valid(data)) {
  try {
    const disk = JSON.parse(await readFile(OUT, 'utf8'));
    if (valid(disk)) console.log(`keeping the file on disk from ${disk.updated}`);
    else warn('no Opta data available; the Power Rankings page will say so');
  } catch {
    warn('no Opta data available; the Power Rankings page will say so');
  }
  process.exit(0);
}
await mkdir(dirname(OUT.pathname), { recursive: true });
await writeFile(OUT, JSON.stringify(data));
console.log(`wrote ${data.teams.length} clubs (data from ${data.updated})`);
