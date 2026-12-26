#!/usr/bin/env node

/**
 * Checks the links in README.md, CONTRIBUTING.md, docs/ and help/.
 *
 *   node scripts/links/check.mjs               links inside the repo, offline
 *   node scripts/links/check.mjs --external    the outside links too
 *   … --report links.json                      also writes what it found
 *
 * Links inside the repo are checked exactly: files, Mintlify routes such as
 * /guides/prompts, the pages docs/mint.json lists, and #anchors. So are full
 * addresses of our own pages (docs.ansvisor.com, github.com/…/blob/main/…):
 * read from the checkout, a page added in the same pull request counts.
 *
 * An outside link is broken only when it is surely gone: 404, 410 or a domain
 * that doesn't exist. Robot blocks (403, 429), server errors and timeouts are
 * warnings and never fail the run. Addresses in .linkcheckignore aren't opened.
 *
 * Exits with 1 when a link is broken. Links in code are examples: not checked.
 */

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OWN_FILES = /^https:\/\/github\.com\/ansvisor\/ansvisor\/(?:blob|tree|edit|raw)\/main(?:\/|$)/;
const OWN_RAW = /^https:\/\/raw\.githubusercontent\.com\/ansvisor\/ansvisor\/main\//;
const OWN_DOCS = /^https?:\/\/docs\.ansvisor\.com(?=[/?#]|$)/;

const TIMEOUT_MS = 15_000;
const PARALLEL = 12;

// ── Reading a file ──────────────────────────────────────────────────────────

/** The text with everything `pattern` matches blanked, its line breaks kept. */
const blank = (text, pattern) => text.replace(pattern, (m) => m.replace(/[^\n]/g, ' '));

/** Without front matter, comments and fenced code. */
function prose(text) {
  let out = blank(text, /^---\n[\s\S]*?\n---(?=\n|$)/);
  out = blank(out, /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*(?:>[ \t]*)*\1[`~]*[ \t]*$|$(?![\s\S]))/gm);
  return blank(blank(out, /<!--[\s\S]*?-->/g), /\{\/\*[\s\S]*?\*\/\}/g);
}

/** Every link of a Markdown or MDX text: [{ line, url }]. */
export function linksOf(text) {
  let rest = blank(prose(text), /(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g);
  const found = [];
  const take = (pattern, urls) => {
    rest = rest.replace(pattern, (...m) => {
      const at = m.find((x, i) => i > 0 && typeof x === 'number');
      const line = rest.slice(0, at).split('\n').length;
      for (const url of urls(m)) found.push({ line, url: url.replaceAll('&amp;', '&') });
      return m[0].replace(/[^\n[\]]/g, ' ');
    });
  };
  // [text](url "title"), ![alt](url), [text](<url>); one level of brackets in the url.
  take(/\]\(\s*(?:<([^>\n]*)>|((?:[^\s()]|\([^\s()]*\))*))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g, (m) => [m[1] ?? m[2]]);
  take(/^[ \t]*\[[^\]\n]+\]:[ \t]*<?([^\s>]+)>?.*$/gm, (m) => [m[1]]);
  take(/\b(?:href|src|url)=(?:\{\s*)?(["'])(.*?)\1/g, (m) => [m[2]]);
  take(/\bsrcset=(["'])(.*?)\1/gi, (m) => m[2].split(',').map((part) => part.trim().split(/\s+/)[0]));
  take(/https?:\/\/[^\s<>"'`{}|\\^[\]]+/g, (m) => {
    let url = m[0].replace(/[.,;:!?*_~]+$/, '');
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
    return [url];
  });
  return found.sort((a, b) => a.line - b.line);
}

/** The heading's text as a reader sees it. */
const plain = (heading) =>
  heading
    .replace(/\s+#+\s*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*]/g, '')
    .trim();

/** GitHub's anchor of a heading. */
export const githubSlug = (heading) =>
  plain(heading)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');

/**
 * Mintlify's anchor of a heading, compared with every heading of the live docs.
 * It differs from GitHub's: "." becomes "-", "/", "&", "%" and "=" stay, runs of
 * "-" become one, and an apostrophe stays as the curly one the page shows.
 */
export const mintlifySlug = (heading) =>
  plain(heading)
    .toLowerCase()
    .replace(/'/g, '’')
    .replace(/[^\p{L}\p{M}\p{N}_’/&%=]+/gu, '-')
    .replace(/([a-z\d]+)-([ts])(?=-|$)/g, '$1$2')
    .replace(/^-|-$/g, '');

/** Every #anchor a page has. */
export function anchorsOf(text, slug) {
  const body = prose(text);
  const seen = new Map();
  const anchors = new Set();
  for (const [, heading] of body.matchAll(/^[ \t]{0,3}#{1,6}[ \t]+(.+)$/gm)) {
    const base = slug(heading);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    // The second heading of a name: "-1" on GitHub, "-2" on Mintlify.
    anchors.add(n === 0 ? base : `${base}-${slug === githubSlug ? n : n + 1}`);
  }
  for (const [, , id] of body.matchAll(/\s(?:id|name)=(["'])(.*?)\1/g)) anchors.add(id);
  return anchors;
}

// ── Links inside the repo ───────────────────────────────────────────────────

const isFile = (file) => existsSync(file) && statSync(file).isFile();

/** The checked files, relative to the repo. */
export function filesToCheck(repo = REPO) {
  const under = (dir) =>
    readdirSync(path.join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) return under(file);
      return /\.mdx?$/.test(entry.name) ? [file] : [];
    });
  return ['README.md', 'CONTRIBUTING.md', ...under('docs'), ...under('help')];
}

const decode = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * What is wrong with a link inside the repo, or null when it's right.
 * undefined: an outside link.
 */
export function internalProblem(repo, file, url) {
  let target = url;
  let base = path.posix.dirname(file);
  let site = file.startsWith('docs/') && file.endsWith('.mdx');

  if (OWN_FILES.test(url) || OWN_RAW.test(url)) {
    target = url.replace(OWN_FILES, '').replace(OWN_RAW, '');
    base = '';
    site = false;
  } else if (OWN_DOCS.test(url)) {
    target = url.replace(OWN_DOCS, '').replace(/^(?=[?#]|$)/, '/');
    site = true;
  } else if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) {
    return undefined;
  }

  const [, rawPath, rawHash = ''] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/s.exec(target);
  const wanted = decode(rawPath);
  const hash = decode(rawHash);
  let page = file;

  if (site && wanted === '/') return null; // the docs' home opens the first page
  if (wanted && site) {
    const root = path.posix.join('docs', wanted.startsWith('/') ? wanted : path.posix.join(path.posix.relative('docs', base), wanted));
    const clean = root.replace(/\/$/, '');
    page = [`${clean}.mdx`, `${clean}.md`].find((p) => isFile(path.join(repo, p)));
    if (!page) {
      // An image or another file, or the pages Mintlify writes itself.
      const written = ['docs/sitemap.xml', 'docs/llms.txt', 'docs/llms-full.txt'];
      const served = path.extname(clean) && !/\.mdx?$/.test(clean) && isFile(path.join(repo, clean));
      return served || written.includes(clean) ? null : `no docs page ${wanted}`;
    }
  } else if (wanted || target === '') {
    if (target === '' && url === '') return 'empty link';
    page = path.posix.normalize(wanted.startsWith('/') ? `.${wanted}` : path.posix.join(base, wanted || '.'));
    if (page.startsWith('..')) return `${wanted} is outside the repo`;
    if (!existsSync(path.join(repo, page))) return `no file ${page}`;
  }

  if (!hash || !/\.mdx?$/.test(page)) return null;
  const text = readFileSync(path.join(repo, page), 'utf8');
  const slug = page.startsWith('docs/') && page.endsWith('.mdx') ? mintlifySlug : githubSlug;
  return anchorsOf(text, slug).has(hash) ? null : `no heading #${hash} in ${page}`;
}

/** The pages, files and links docs/mint.json names: [{ url, page }]. */
export function mintEntries(mint) {
  const entries = [];
  const walk = (value, key) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (key === 'pages' && typeof item === 'string') entries.push({ url: `/${item}`, page: true });
        else walk(item, key);
      }
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, k);
    } else if (typeof value === 'string' && key !== '$schema') {
      if (/^https?:\/\//.test(value)) entries.push({ url: value });
      else if (key === 'openapi') entries.push({ url: `/${value.replace(/^\//, '')}` });
      else if (value.startsWith('/')) entries.push({ url: value });
    }
  };
  walk(mint);
  return entries;
}

// ── Outside links ───────────────────────────────────────────────────────────

/** .linkcheckignore: one regular expression a line, # for comments. */
export const readIgnore = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => new RegExp(line));

/** { level: 'ok' | 'warning' | 'broken', reason } from a status or an error. */
export function verdict({ status, code }) {
  if (code === 'ENOTFOUND') return { level: 'broken', reason: "the domain doesn't exist" };
  if (code) return { level: 'warning', reason: `no answer (${code})` };
  if (status === 404 || status === 410) return { level: 'broken', reason: `${status}` };
  if (status >= 400) return { level: 'warning', reason: `answered ${status}` };
  return { level: 'ok' };
}

async function open(url) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; docs-link-check)', accept: 'text/html,*/*' },
    });
    await response.body?.cancel().catch(() => {});
    return { status: response.status };
  } catch (error) {
    return { code: error.cause?.code ?? error.name };
  }
}

/** Opens a link, and once more before calling it anything but right. */
export async function checkOutside(url, { opener = open, wait = 2000 } = {}) {
  const first = verdict(await opener(url));
  if (first.level === 'ok') return first;
  await new Promise((resolve) => setTimeout(resolve, wait));
  return verdict(await opener(url));
}

// ── The run ─────────────────────────────────────────────────────────────────

export async function run({ repo = REPO, external = false } = {}) {
  const broken = [];
  const warnings = [];
  const outside = new Map();
  let checked = 0;

  const look = (file, line, url) => {
    checked += 1;
    const problem = internalProblem(repo, file, url);
    if (problem) broken.push({ where: [`${file}:${line}`], url, reason: problem });
    if (problem !== undefined || !/^(?:https?:)?\/\//i.test(url)) return;
    const address = url.replace(/^\/\//, 'https://').replace(/#.*$/s, '');
    outside.set(address, [...(outside.get(address) ?? []), `${file}:${line}`]);
  };

  for (const file of filesToCheck(repo)) {
    for (const { line, url } of linksOf(readFileSync(path.join(repo, file), 'utf8'))) look(file, line, url);
  }

  const mintText = readFileSync(path.join(repo, 'docs/mint.json'), 'utf8');
  for (const { url } of mintEntries(JSON.parse(mintText))) {
    const at = mintText.indexOf(`"${url}"`) >= 0 ? mintText.indexOf(`"${url}"`) : mintText.indexOf(`"${url.slice(1)}"`);
    const line = mintText.slice(0, at).split('\n').length;
    // Its paths are the docs site's, as an .mdx page's are.
    const problem = internalProblem(repo, 'docs/mint.mdx', url);
    if (problem === undefined) look('docs/mint.json', line, url);
    else {
      checked += 1;
      if (problem) broken.push({ where: [`docs/mint.json:${line}`], url, reason: problem });
    }
  }

  let opened = 0;
  if (external) {
    const ignore = readIgnore(readFileSync(path.join(repo, '.linkcheckignore'), 'utf8'));
    const queue = [...outside].filter(([url]) => !ignore.some((pattern) => pattern.test(url)));
    opened = queue.length;
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [url, where] = next;
        const { level, reason } = await checkOutside(url);
        if (level !== 'ok') (level === 'broken' ? broken : warnings).push({ where, url, reason });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }
  const byPlace = (a, b) => a.where[0].localeCompare(b.where[0], 'en', { numeric: true });
  return { checked, opened, broken: broken.sort(byPlace), warnings: warnings.sort(byPlace) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const result = await run({ external: args.includes('--external') });
  const lines = (list) => list.map((l) => `  ${l.where.join(', ')}\n    ${l.url}: ${l.reason}`).join('\n');
  if (result.warnings.length) console.log(`${result.warnings.length} not sure (not a failure):\n${lines(result.warnings)}\n`);
  if (result.broken.length) console.log(`${result.broken.length} broken:\n${lines(result.broken)}\n`);
  console.log(`${result.checked} links read, ${result.opened} outside addresses opened, ${result.broken.length} broken.`);
  const report = args.indexOf('--report');
  if (report >= 0) writeFileSync(args[report + 1], JSON.stringify(result, null, 2));
  process.exitCode = result.broken.length ? 1 : 0;
}
