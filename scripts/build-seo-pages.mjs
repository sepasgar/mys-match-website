// Static, indexable pages for every upcoming event and open job (SEO, Nov 2026).
//
// WHY: events/event.html?id= and jobs/job.html?id= are filled by JavaScript, so
// crawlers that don't run it (most AI bots: GPTBot, PerplexityBot, ClaudeBot…)
// saw an empty "Loading…" page, the event page was noindex, and no event or job
// was in the sitemap. This script writes, for each one:
//   • /events/<slug>-<id8>/index.html, /jobs/<slug>-<id8>/index.html — a copy of
//     the normal detail page (same look, same live registration form) with the
//     title, description, canonical, Open Graph tags and schema.org Event /
//     JobPosting data already in the HTML, plus the text in the hero;
//   • /seo-pages.json — id → page path, so the listings link to these pages;
//   • the event/job URLs in sitemap.xml and a plain link list in the listings
//     (inside <noscript>), between SEO:* markers.
// Pages of events/jobs that are gone are deleted again (only folders this
// script wrote, recognised by <meta name="mm-generated">).
//
// Run: node scripts/build-seo-pages.mjs   (Node 18+, no packages). The GitHub
// Action .github/workflows/seo-pages.yml runs it every 3 hours and commits any
// change. Output is deterministic (no timestamps), so an unchanged list = no commit.
// Reads only the same public RPCs the website already calls with the anon key.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://www.mysmatch.com';
const SUPABASE_URL = 'https://fgekipaehyzizwvaiijz.supabase.co';
const GEN_MARK = '<meta name="mm-generated" content="seo-pages">';
const FALLBACK_IMAGE = SITE + '/og-image-v3.jpg';

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => {
  const full = path.join(ROOT, p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  // Only touch files whose content changed (keeps git quiet).
  if (fs.existsSync(full) && fs.readFileSync(full, 'utf8') === s) return;
  fs.writeFileSync(full, s);
};

// The anon key is public (it ships in js/supabase.js and the app); read it from
// there so a key rotation needs no second edit.
const ANON = (read('js/supabase.js').match(/SUPABASE_ANON_KEY\s*=\s*'([^']+)'/) || [])[1];
if (!ANON) throw new Error('anon key not found in js/supabase.js');

// Retries a few times: a single network hiccup shouldn't fail the scheduled run
// (a failed run changes nothing; pages stay as they were).
async function rpc(name, body, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await rpcOnce(name, body); } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
}

async function rpcOnce(name, body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
}

const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON inside <script>: "</script>" must never appear literally.
const ldJson = (o) => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>';
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { s = oneLine(s); return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…'; };

// "Quiz Night at Ostello Bello" → "quiz-night-at-ostello-bello". Umlauts etc.
// lose their accents (ä→a, ß→ss); non-Latin titles fall back to the kind.
function slugify(s, fallback) {
  const out = String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return out || fallback;
}
// The first 8 id characters keep two events with the same title apart.
const pagePath = (kind, title, id) => `/${kind}/${slugify(title, kind === 'events' ? 'event' : 'job')}-${String(id).slice(0, 8)}/`;

// ── dates: show and tag the time the organiser typed, in the event's zone ──
function zoned(iso, timeZone) {
  const d = new Date(iso);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const off = (parts.timeZoneName || 'GMT').replace('GMT', '') || '+00:00';
  return {
    // e.g. 2026-12-02T19:00:00+01:00 — what schema.org startDate wants.
    iso: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00${off}`,
    label: new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d)
      + ', ' + `${parts.hour}:${parts.minute}`,
    short: new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(d),
  };
}

// ── turn a detail-page template into one item's static page ──
function fromTemplate(tpl, { id, head, state, ownPath, detailFile }) {
  let s = tpl;
  const swap = (name, html) => {
    const re = new RegExp(`<!-- ${name}[\\s\\S]*?<!-- /${name} -->`);
    if (!re.test(s)) throw new Error(`marker ${name} missing in ${detailFile}`);
    s = s.replace(re, () => html);
  };
  swap('SEO:HEAD', GEN_MARK + '\n' + head);
  swap('SEO:STATE', state);
  s = s.replace('<html lang="en">', () => `<html lang="en" data-id="${esc(id)}">`);
  // The language switch on the template points at the bare detail page; give
  // it the id (the translated pages still use ?id=) and this page for English.
  const base = detailFile.replace(/\.html$/, ''); // events/event
  s = s.replace(new RegExp(`href="/(de|fa|tr|it|es)/${base}"`, 'g'), (_, l) => `href="/${l}/${base}.html?id=${encodeURIComponent(id)}"`);
  s = s.replace(new RegExp(`href="/${base}"`, 'g'), () => `href="${ownPath}"`);
  // hreflang links name the bare template URL; wrong for this page, so drop them.
  s = s.replace(/<link rel="alternate" hreflang="[^"]*" href="[^"]*">\n?/g, '');
  return s;
}

function headTags({ title, description, url, image, ld }) {
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" id="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="MysMatch">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    ld ? ldJson(ld) : '',
  ].filter(Boolean).join('\n');
}

// ── events ──
function eventPage(tpl, ev) {
  const own = pagePath('events', ev.title, ev.id);
  const url = SITE + own;
  const tz = ev.timezone || 'Europe/Berlin';
  const when = ev.starts_at ? zoned(ev.starts_at, tz) : null;
  // In-app-only events come without location / city (server-side); never guess one.
  const city = oneLine(ev.city);
  const place = oneLine(ev.location) || city;
  const priceNote = oneLine(ev.price_note);
  const price = priceNote || (!ev.price || Number(ev.price) === 0 ? 'Free' : '€' + ev.price);
  const image = ev.event_image || FALLBACK_IMAGE;

  const title = `${ev.title}${city ? ' — ' + city : ''}${when ? ', ' + when.short : ''} | MysMatch`;
  const description = clip([when && when.label, city && 'in ' + city, price].filter(Boolean).join(' · ') + '. ' + oneLine(ev.description), 158);

  // Google's Event rich result needs name, startDate and a location; without a
  // public location (in-app-only) we leave the structured data out.
  const ld = when && place ? {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: ev.title,
    description: clip(ev.description, 1000) || undefined,
    startDate: when.iso,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: place,
      address: { '@type': 'PostalAddress', ...(ev.location ? { streetAddress: oneLine(ev.location) } : {}), ...(city ? { addressLocality: city } : {}) },
    },
    image: [image],
    url,
    offers: {
      '@type': 'Offer',
      price: Number(ev.price) || 0,
      priceCurrency: 'EUR',
      // External events: registration is on the organiser's site.
      url: ev.external_url || url,
      availability: 'https://schema.org/InStock',
    },
  } : null;

  const facts = [when && when.label, place, price].filter(Boolean).map(esc).join(' · ');
  const state = `<div id="state" class="center-state">
        <h1>${esc(ev.title)}</h1>
        <p>${facts}</p>
        ${ev.description ? `<p style="font-size:16px;line-height:1.6;max-width:70ch;white-space:pre-wrap">${esc(clip(ev.description, 700))}</p>` : ''}
        <p style="font-size:16px">${ev.external_url ? `<a href="${esc(ev.external_url)}" rel="noopener">Register on the organiser's site ↗</a>` : 'Register on this page or in the MysMatch app.'}</p>
      </div>`;
  return { path: own, html: fromTemplate(tpl, { id: ev.id, head: headTags({ title, description, url, image, ld }), state, ownPath: own, detailFile: 'events/event.html' }) };
}

// ── jobs ──
const JOB_TYPES = { full_time: 'FULL_TIME', part_time: 'PART_TIME', mini_job: 'PART_TIME', internship: 'INTERN', volunteer: 'VOLUNTEER' };
const JOB_LABELS = { full_time: 'Full-time', part_time: 'Part-time', mini_job: 'Mini job', internship: 'Internship', volunteer: 'Volunteer' };
function jobPage(tpl, j) {
  const own = pagePath('jobs', j.title, j.id);
  const url = SITE + own;
  // Organisations type "-" when there's no fixed city (same rule as job.html).
  const city = oneLine(j.city) === '-' ? '' : oneLine(j.city);
  const loc = [city, oneLine(j.country)].filter(Boolean).join(', ');
  const type = j.duration_days != null ? 'Temporary job' : (JOB_LABELS[j.employment_type] || 'Job');
  const logo = j.company_logo || j.org_avatar_url;
  const title = `${j.title} at ${j.company}${city ? ' — ' + city : ''} | MysMatch Jobs`;
  const description = clip(`${type}${loc ? ' in ' + loc : ''}${j.salary ? ' · ' + oneLine(j.salary) : ''}. ${oneLine(j.description)}`, 158);
  // Same JobPosting as job.html builds in the browser (kept in step with it).
  const ld = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: j.title,
    description: esc(j.description).replace(/\n/g, '<br>'),
    datePosted: String(j.created_at).slice(0, 10),
    employmentType: j.duration_days != null ? 'TEMPORARY' : (JOB_TYPES[j.employment_type] || 'OTHER'),
    hiringOrganization: { '@type': 'Organization', name: j.company, ...(logo ? { logo } : {}) },
    jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', ...(city ? { addressLocality: city } : {}), ...(j.country ? { addressCountry: j.country } : {}) } },
    identifier: { '@type': 'PropertyValue', name: 'MysMatch', value: j.id },
    ...(j.end_date ? { validThrough: j.end_date + 'T23:59:59+01:00' } : {}),
    directApply: false,
    url,
  };
  const facts = [j.company, type, loc, oneLine(j.salary)].filter(Boolean).map(esc).join(' · ');
  const state = `<div id="state" class="center-state">
        <h1>${esc(j.title)}</h1>
        <p>${facts}</p>
        ${(j.requirements || []).length ? `<p style="font-size:16px">Requirements: ${j.requirements.map(esc).join(', ')}</p>` : ''}
        <p style="font-size:16px;line-height:1.6;max-width:70ch;white-space:pre-wrap">${esc(clip(j.description, 900))}</p>
        <p style="font-size:16px">Apply in the MysMatch app.</p>
      </div>`;
  return { path: own, lastmod: String(j.created_at).slice(0, 10), html: fromTemplate(tpl, { id: j.id, head: headTags({ title, description, url, image: logo || FALLBACK_IMAGE, ld }), state, ownPath: own, detailFile: 'jobs/job.html' }) };
}

// ── marker blocks in sitemap / listings ──
function replaceBlock(file, name, inner) {
  const s = read(file);
  const re = new RegExp(`(<!-- ${name}[\\s\\S]*?-->)[\\s\\S]*?(\\s*<!-- /${name} -->)`);
  if (!re.test(s)) throw new Error(`marker ${name} missing in ${file}`);
  write(file, s.replace(re, (_, open, close) => open + inner + close));
}

function removeStale(dir, keep) {
  for (const name of fs.readdirSync(path.join(ROOT, dir))) {
    const idx = path.join(ROOT, dir, name, 'index.html');
    if (!fs.existsSync(idx)) continue;
    if (!fs.readFileSync(idx, 'utf8').includes(GEN_MARK)) continue; // hand-made page: never touch
    if (!keep.has(`/${dir}/${name}/`)) {
      fs.rmSync(path.join(ROOT, dir, name), { recursive: true, force: true });
      console.log('removed', `/${dir}/${name}/`);
    }
  }
}

async function main() {
  // Events from the start of today (Berlin), like the listing; ended ones drop
  // out the day after, and their page is removed on the next run.
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  today.setHours(0, 0, 0, 0);
  const [events, jobs] = await Promise.all([
    rpc('get_web_events', { p_from: today.toISOString() }),
    rpc('get_public_jobs', { p_limit: 200 }),
  ]);
  if (!Array.isArray(events) || !Array.isArray(jobs)) throw new Error('unexpected RPC result');

  const evTpl = read('events/event.html');
  const jobTpl = read('jobs/job.html');
  const manifest = { events: {}, jobs: {} };
  const urls = [];

  const evPages = events.filter((e) => e && e.id && e.title).map((e) => ({ e, p: eventPage(evTpl, e) }));
  for (const { e, p } of evPages) { write(p.path.slice(1) + 'index.html', p.html); manifest.events[e.id] = p.path; urls.push({ loc: SITE + p.path, freq: 'daily' }); }
  const jobPages = jobs.filter((j) => j && j.id && j.title).map((j) => ({ j, p: jobPage(jobTpl, j) }));
  for (const { j, p } of jobPages) { write(p.path.slice(1) + 'index.html', p.html); manifest.jobs[j.id] = p.path; urls.push({ loc: SITE + p.path, freq: 'weekly', lastmod: p.lastmod }); }

  removeStale('events', new Set(Object.values(manifest.events)));
  removeStale('jobs', new Set(Object.values(manifest.jobs)));
  write('seo-pages.json', JSON.stringify(manifest, null, 2) + '\n');

  replaceBlock('sitemap.xml', 'SEO:GENERATED', urls.map((u) =>
    `\n  <url>\n    <loc>${esc(u.loc)}</loc>\n${u.lastmod ? `    <lastmod>${u.lastmod}</lastmod>\n` : ''}    <changefreq>${u.freq}</changefreq>\n    <priority>0.6</priority>\n  </url>`).join(''));

  const list = (items) => items.length
    ? `\n<noscript><ul>${items.map(([href, text]) => `<li><a href="${esc(href)}">${esc(text)}</a></li>`).join('')}</ul></noscript>`
    : '';
  const evList = list(evPages.map(({ e, p }) => {
    const w = e.starts_at ? zoned(e.starts_at, e.timezone || 'Europe/Berlin').label : '';
    return [p.path, [e.title, e.city, w].filter(Boolean).join(' — ')];
  }));
  const jobList = list(jobPages.map(({ j, p }) => [p.path, `${j.title} — ${j.company}${j.city && j.city !== '-' ? ', ' + j.city : ''}`]));
  // The translated listings (i18n/build.py copies) carry the same block; keep
  // them current too, or they'd list ended events until the next i18n build.
  for (const lang of ['', 'de/', 'fa/', 'tr/', 'it/', 'es/']) {
    if (fs.existsSync(path.join(ROOT, lang + 'events/index.html'))) replaceBlock(lang + 'events/index.html', 'SEO:LIST', evList);
    if (fs.existsSync(path.join(ROOT, lang + 'jobs/index.html'))) replaceBlock(lang + 'jobs/index.html', 'SEO:LIST', jobList);
  }

  console.log(`events: ${evPages.length}, jobs: ${jobPages.length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
