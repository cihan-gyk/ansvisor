import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  anchorsOf,
  checkOutside,
  githubSlug,
  internalProblem,
  linksOf,
  mintEntries,
  mintlifySlug,
  readIgnore,
  run,
  verdict,
} from './check.mjs';
import { issueBody, syncIssue, TITLE } from './issue.mjs';

const repo = mkdtempSync(path.join(tmpdir(), 'links-'));
after(() => rmSync(repo, { recursive: true, force: true }));
const write = (file, text) => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};
write('README.md', '# Hi\n\n## Two & three\n\n[a](docs/guides/prompts.mdx) [b](nope.md)\n');
write('CONTRIBUTING.md', 'See [the top](README.md#two--three).\n');
write('docs/images/a.jpg', '');
write('docs/guides/prompts.mdx', "---\ntitle: x\n---\n\n## What's new\n\n## robots.txt\n\n## robots.txt\n\n[gone](/guides/gone)\n");
write('docs/release.md', '[up](../README.md)\n');
write('docs/mint.json', '{\n  "favicon": "/images/a.jpg",\n  "navigation": [{ "group": "G", "pages": ["guides/prompts", { "group": "H", "pages": ["guides/lost"] }] }]\n}\n');
write('help/README.md', 'No links.\n');
write('.linkcheckignore', '');

test('reads every kind of link, with its line', () => {
  const text = [
    '---',
    'url: https://front.matter',
    '---',
    '[a](/a "title") ![b](b.png) [c](<c d.md>) [w](https://x.org/A_(b))',
    '[![badge](https://img.org/i.svg)](https://to.org)',
    '<Card href="/card" /> <img src={"/pic.jpg"} srcset="/one.png 1x, /two.png 2x" />',
    '[ref]: https://ref.org',
    'Bare https://bare.org/x. And (https://paren.org).',
    '`[no](/code)` <!-- [no](/comment) --> {/* [no](/mdx) */}',
    '    ```bash',
    '    curl https://fenced.org',
    '    ```',
    '[z](/z?a=1&amp;b=2)',
  ].join('\n');
  assert.deepEqual(
    linksOf(text).map((l) => `${l.line} ${l.url}`),
    [
      '4 /a', '4 b.png', '4 c d.md', '4 https://x.org/A_(b)',
      '5 https://img.org/i.svg', '5 https://to.org',
      '6 /card', '6 /pic.jpg', '6 /one.png', '6 /two.png',
      '7 https://ref.org',
      '8 https://bare.org/x', '8 https://paren.org',
      '13 /z?a=1&b=2',
    ],
  );
});

test("makes Mintlify's anchors, as the live docs have them", () => {
  for (const [heading, slug] of [
    ['Web (`web/.env`)', 'web-web/-env'],
    ["What's in the images", 'what’s-in-the-images'],
    ['Notes & limits', 'notes-&-limits'],
    ['E-E-A-T', 'e-e-at'],
    ['Signature (`content_draft.sent`)', 'signature-content_draft-sent'],
    ['How sure: the p-value and the 90% interval', 'how-sure-the-p-value-and-the-90%-interval'],
  ]) assert.equal(mintlifySlug(heading), slug);
  assert.deepEqual([...anchorsOf('## A\n\n## A\n\n```\n## no\n```\n<a id="own"></a>', mintlifySlug)], ['a', 'a-2', 'own']);
});

test("makes GitHub's anchors", () => {
  assert.equal(githubSlug('Two & [three](x.md)'), 'two--three');
  assert.deepEqual([...anchorsOf('# A\n# A', githubSlug)], ['a', 'a-1']);
});

test('checks a link inside the repo', () => {
  const page = 'docs/guides/prompts.mdx';
  const right = [
    '/guides/prompts', '/guides/prompts/', '/guides/prompts?x=1#robots-txt-2', '#what’s-new', '#what%E2%80%99s-new',
    './prompts', '/images/a.jpg', '/', 'https://docs.ansvisor.com', 'https://docs.ansvisor.com/guides/prompts',
    'https://github.com/ansvisor/ansvisor/blob/main/README.md#two--three', 'https://github.com/ansvisor/ansvisor/tree/main/docs',
  ];
  for (const url of right) assert.equal(internalProblem(repo, page, url), null, url);
  const wrong = [
    '/guides/gone', '/guides', '/guides/prompts#gone', '#whats-new', '/images/b.jpg', '../../README.md', '',
    'https://docs.ansvisor.com/gone', 'https://github.com/ansvisor/ansvisor/blob/main/gone.md',
  ];
  for (const url of wrong) assert.equal(typeof internalProblem(repo, page, url), 'string', url);
  assert.equal(internalProblem(repo, 'docs/release.md', '../README.md#hi'), null);
  assert.match(internalProblem(repo, 'README.md', '../secret'), /outside the repo/);
  for (const url of ['https://x.org', 'mailto:a@b.c', '//x.org']) assert.equal(internalProblem(repo, page, url), undefined);
});

test('lists what mint.json names', () => {
  const mint = { $schema: 'https://s.org', openapi: 'api/o.yaml', favicon: '/f.svg', tabs: [{ url: 'guides' }], navigation: [{ pages: ['a', { pages: ['b'] }] }], x: { url: 'https://x.org' } };
  assert.deepEqual(mintEntries(mint).map((e) => e.url), ['/api/o.yaml', '/f.svg', '/a', '/b', 'https://x.org']);
});

test('the offline run names the file and line of each broken link', async () => {
  const { broken, opened } = await run({ repo });
  assert.equal(opened, 0);
  assert.deepEqual(
    broken.map((l) => `${l.where[0]} ${l.url}`),
    ['docs/guides/prompts.mdx:11 /guides/gone', 'docs/mint.json:3 /guides/lost', 'README.md:5 nope.md'],
  );
});

test('only a missing page or domain is broken; a slow or blocked site is a warning', async () => {
  const level = (answer) => verdict(answer).level;
  assert.deepEqual([{ status: 404 }, { status: 410 }, { code: 'ENOTFOUND' }].map(level), ['broken', 'broken', 'broken']);
  assert.deepEqual(
    [{ status: 403 }, { status: 429 }, { status: 503 }, { code: 'TimeoutError' }, { code: 'EAI_AGAIN' }].map(level),
    Array(5).fill('warning'),
  );
  const answers = [{ status: 404 }, { status: 200 }];
  assert.equal((await checkOutside('https://x.org', { opener: async () => answers.shift(), wait: 0 })).level, 'ok');
});

test('the ignore list covers sign-in pages, this computer and examples', () => {
  const ignore = readIgnore(readFileSync(new URL('../../.linkcheckignore', import.meta.url), 'utf8'));
  const ignored = (url) => ignore.some((p) => p.test(url));
  for (const url of ['https://app.ansvisor.com/dashboard/prompts', 'http://localhost:3000', 'https://www.example.com/a'])
    assert.ok(ignored(url), url);
  for (const url of ['https://app.ansvisor.com/sign-up', 'https://myexample.com', 'https://github.com/a/b'])
    assert.ok(!ignored(url), url);
});

const fakeGithub = (issues) => {
  const calls = [];
  const call = (name) => async (args) => {
    calls.push([name, args]);
    return { data: { number: 9 } };
  };
  return { calls, paginate: async () => issues, rest: { issues: { listForRepo: null, create: call('create'), update: call('update') } } };
};
const bot = { number: 5, title: TITLE, user: { login: 'github-actions[bot]' } };
const broken = [{ url: 'https://x.org/@someone`', reason: '404', where: ['README.md:1'] }];
const sync = (github, list) => syncIssue({ github, repo: { owner: 'o', repo: 'r' }, broken: list, runUrl: 'https://run' });

test('keeps one issue: opens it, updates it, closes it', async () => {
  let github = fakeGithub([{ ...bot, number: 1, user: { login: 'someone' } }, { ...bot, number: 2, pull_request: {} }]);
  assert.equal(await sync(github, broken), 'opened #9');
  assert.deepEqual(github.calls.map(([name]) => name), ['create']);

  github = fakeGithub([bot]);
  assert.equal(await sync(github, broken), 'updated #5');
  assert.equal(github.calls[0][1].issue_number, 5);

  github = fakeGithub([bot]);
  assert.equal(await sync(github, []), 'closed #5');
  assert.equal(github.calls[0][1].state, 'closed');

  github = fakeGithub([]);
  assert.equal(await sync(github, []), 'nothing broken');
  assert.deepEqual(github.calls, []);
});

test('the issue shows addresses as code and stays within its size', () => {
  assert.match(issueBody(broken, 'https://run'), /- \[ \] `https:\/\/x\.org\/@someone `: 404/);
  const many = Array.from({ length: 2000 }, () => broken[0]);
  const body = issueBody(many, 'https://run');
  assert.ok(body.length < 65_536);
  assert.match(body, /and \d+ more/);
});
