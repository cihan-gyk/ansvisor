import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

/**
 * A person's keywords the whole way (#3645, 00731), on tables kept in
 * memory: sent, grouped and shown with no model called; then the groups
 * kept, and only those, written at their stages. What the plan's cap leaves
 * waits for the next round, and an import from before 00731 goes on.
 */

let db;
let nextId;
const generateObject = vi.hoisted(() => vi.fn());
const reserveAiBudget = vi.hoisted(() => vi.fn());

const uuid = () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, '0')}`;
const DEFAULTS = {
  keyword_imports: {
    status: 'uploading',
    stop_reason: null,
    work_started_at: null,
    groups: 0,
    groups_written: 0,
    prompts_written: 0,
  },
  keyword_import_groups: { status: 'waiting', skipped: false, prompts: 0 },
};

/** A query over the tables in memory: the filters and orders the routes use. */
function from(name) {
  const rows = (db[name] ??= []);
  const tests = [];
  const orders = [];
  let op = 'select';
  let payload;
  let options = {};
  let slice = [0, Infinity];
  const run = () => {
    if (op === 'insert' || op === 'upsert') {
      const added = [payload].flat().map((r) => ({
        id: uuid(),
        created_at: new Date().toISOString(),
        started_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 30 * 864e5).toISOString(),
        ...DEFAULTS[name],
        ...r,
      }));
      rows.push(...added);
      return { data: added, error: null };
    }
    let found = rows.filter((r) => tests.every((t) => t(r)));
    if (op === 'update') found.forEach((r) => Object.assign(r, payload));
    if (op === 'delete') db[name] = rows.filter((r) => !found.includes(r));
    const count = found.length;
    for (const [column, up] of [...orders].reverse()) {
      found = [...found].sort(
        (a, b) => (a[column] > b[column] ? 1 : a[column] < b[column] ? -1 : 0) * (up ? 1 : -1),
      );
    }
    found = found.slice(...slice).map((r) => ({ ...r }));
    return { data: options.head ? null : found, count, error: null };
  };
  const q = {
    select: (_columns, o) => ((options = o ?? options), q),
    insert: (r) => ((op = 'insert'), (payload = r), q),
    upsert: (r) => ((op = 'upsert'), (payload = r), q),
    update: (r) => ((op = 'update'), (payload = r), q),
    delete: () => ((op = 'delete'), q),
    eq: (c, v) => (c.includes('.') || tests.push((r) => r[c] === v), q),
    in: (c, v) => (tests.push((r) => v.includes(r[c])), q),
    lt: (c, v) => (tests.push((r) => r[c] < v), q),
    gt: (c, v) => (tests.push((r) => r[c] > v), q),
    gte: (c, v) => (tests.push((r) => r[c] >= v), q),
    order: (c, o) => (orders.push([c, o?.ascending !== false]), q),
    limit: (n) => ((slice = [0, n]), q),
    range: (a, b) => ((slice = [a, b + 1]), q),
    single: async () => ({ data: run().data[0], error: null }),
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
    then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
  };
  return q;
}

vi.mock('../config/supabase.js', () => ({ default: { from: (name) => from(name) } }));
vi.mock('ai', () => ({ generateObject }));
vi.mock('../lib/ai-provider.js', () => ({ resolveModel: (id) => id }));
vi.mock('../lib/plan-guard.js', () => ({
  requireFeature: () => (_req, _res, next) => next(),
  getOrgPlan: async () => db.plan,
  reserveAiBudget,
}));
vi.mock('../lib/access.js', () => ({
  MANAGER_ROLES: ['admin', 'manager'],
  assertBrandAccess: async () => ({ orgId: 'o1' }),
  assertRole: async () => {},
}));
vi.mock('../lib/kept-topic-prompts.js', () => ({
  insertSuggestionRows: async (rows) => {
    db.prompt_suggestions.push(...rows);
    return rows;
  },
}));

const { default: router } = await import('./keyword-imports.js');

const BRAND = '33333333-3333-4333-8333-333333333333';
let server;
let baseUrl;

const call = async (method, path, body) => {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};

const settled = (id) =>
  vi.waitFor(() => {
    const row = db.keyword_imports.find((r) => r.id === id);
    expect(row.status).toBe('ready');
    expect(row.work_started_at).toBe(null);
  });

/** A list sent and grouped, as the window does it: the import's id. */
async function group(texts, settings = {}) {
  const created = await call('POST', '/', { brandId: BRAND, ...settings });
  expect(created.status).toBe(201);
  const { id } = created.body;
  const keywords = texts.map((text) => ({ text, volume: null }));
  expect((await call('PUT', `/${id}/chunks/0`, { keywords })).status).toBe(200);
  expect((await call('POST', `/${id}/start`)).status).toBe(202);
  await settled(id);
  return id;
}

const PRICE = [
  'trail shoes price',
  'cheap trail shoes',
  'buy trail shoes',
  'trail shoes under 100',
];
const LEARN = ['how to lace boots', 'why boots squeak', 'how to dry boots'];
const PLAIN = ['wool socks', 'ski socks', 'red socks'];

/** The groups a round offers, by the word they share. */
const offerOf = async (id) => (await call('GET', `/${id}`)).body.round;
const named = (round, word) => round.groups.find((g) => g.label.toLowerCase().includes(word));

beforeEach(async () => {
  nextId = 0;
  db = {
    plan: { limits: { maxPrompts: 250 } },
    brands: [{ id: BRAND, name: 'Acme', description: null, language: 'en' }],
    topics: [],
    prompts: [],
    prompt_suggestions: [],
    keyword_imports: [],
  };
  reserveAiBudget.mockReset().mockResolvedValue({ charge: vi.fn(), release: vi.fn() });
  // Two prompts for each group asked, the model calling every one "compare".
  generateObject.mockReset().mockImplementation(async ({ prompt }) => ({
    usage: {},
    object: {
      groups: [...prompt.matchAll(/^(G\d+): "(.*)"$/gm)].map(([, group, label]) => ({
        group,
        topic: label,
        prompts: [1, 2].map((n) => ({
          text: `Question ${n} about ${label}?`,
          stage: 'compare',
          keywords: [],
        })),
      })),
    },
  }));
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => {
    req.user = { id: 'u1' };
    req.log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    next();
  });
  app.use('/', router);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('looking before writing', () => {
  it('groups and shows with no model, no AI budget held, no round used and nothing written', async () => {
    const id = await group([...PRICE, ...LEARN, ...PLAIN], {
      stages: ['learn', 'compare', 'choose'],
    });
    const round = await offerOf(id);
    expect(named(round, 'trail')).toEqual(
      expect.objectContaining({ size: 4, stage: 'choose', ticked: true }),
    );
    expect(named(round, 'boots').stage).toBe('learn');
    expect(named(round, 'socks').stage).toBe(null);
    expect(named(round, 'socks').sample).toEqual(['red socks', 'ski socks', 'wool socks']);
    expect(generateObject).not.toHaveBeenCalled();
    expect(reserveAiBudget).not.toHaveBeenCalled();
    expect(db.prompt_suggestions).toEqual([]);
    expect(db.keyword_import_rounds ?? []).toEqual([]);

    // Coming back later finds it waiting there.
    const { body } = await call('GET', `/?brandId=${BRAND}`);
    expect(body.import).toEqual(
      expect.objectContaining({ id, status: 'ready', groups_waiting: 3, groups_written: 0 }),
    );
  });

  it('writes only the groups kept, at the stages picked, in one call', async () => {
    const id = await group([...PRICE, ...LEARN, ...PLAIN], {
      stages: ['learn', 'compare', 'choose'],
    });
    const round = await offerOf(id);
    const res = await call('POST', `/${id}/next`, {
      groups: [
        { id: named(round, 'boots').id, stage: 'choose' },
        { id: named(round, 'socks').id, stage: null },
      ],
    });
    expect(res.status).toBe(202);
    await settled(id);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(generateObject.mock.calls[0][0].prompt).not.toMatch(/trail/i);
    const stages = Object.fromEntries(
      db.prompt_suggestions.map((s) => [s.source_data.groupLabel, s.funnel_stage]),
    );
    // Its own pick; and the model's, from the same call, for the one on Auto.
    expect(stages).toEqual({ Boots: 'choose', Socks: 'compare' });

    // The one unticked waits, and comes back unticked.
    const later = await offerOf(id);
    expect(later.groups.map((g) => [g.label, g.ticked])).toEqual([['Trail shoes', false]]);
  });

  it('gives every group the one stage ticked', async () => {
    const id = await group([...PRICE, ...LEARN], { stages: ['compare'] });
    const round = await offerOf(id);
    expect(round.stages).toEqual(['compare']);
    expect(round.groups.map((g) => g.stage)).toEqual(['compare', 'compare']);
  });

  it('offers a short list’s keywords as one group, ticked', async () => {
    const id = await group(['trail shoes price', 'wool socks']);
    const round = await offerOf(id);
    expect(round.groups).toEqual([
      expect.objectContaining({ other: true, size: 2, ticked: true, stage: 'choose' }),
    ]);
    expect((await call('GET', `/${id}`)).body.import.groups_waiting).toBe(1);
  });

  it('leaves the other group unticked beside real ones, and out of the count', async () => {
    const id = await group([...PRICE, 'wool socks']);
    const round = await offerOf(id);
    expect(round.groups.map((g) => [g.other, g.ticked])).toEqual([
      [false, true],
      [true, false],
    ]);
    expect((await call('GET', `/${id}`)).body.import.groups_waiting).toBe(1);
  });
});

describe('limits', () => {
  /** Twelve groups of three keywords. */
  const many = Array.from({ length: 12 }, (_, i) =>
    ['x', 'y', 'z'].map((c) => `${c}${i} subject${String.fromCharCode(97 + i)}`),
  ).flat();

  it("offers the plan's cap at most, and the rest in the next round", async () => {
    db.plan = { limits: { maxPrompts: 50 } };
    const id = await group(many);
    const first = await offerOf(id);
    expect(first.max).toBe(10);
    expect(first.groups).toHaveLength(10);
    expect((await call('GET', `/${id}`)).body.import.groups_waiting).toBe(12);
    await call('POST', `/${id}/next`);
    await settled(id);
    const next = await offerOf(id);
    expect(next.groups).toHaveLength(2);
    expect(db.prompt_suggestions).toHaveLength(20);
  });

  it('takes no group past the ones offered', async () => {
    db.plan = { limits: { maxPrompts: 50 } };
    const id = await group(many);
    const offered = new Set((await offerOf(id)).groups.map((g) => g.id));
    const past = db.keyword_import_groups.find((g) => !offered.has(g.id));
    const res = await call('POST', `/${id}/next`, { groups: [{ id: past.id, stage: null }] });
    expect(res.status).toBe(409);
    expect(generateObject).not.toHaveBeenCalled();
  });

  it('counts a round a write, three a day, however many lists are grouped', async () => {
    for (let i = 0; i < 3; i++) {
      const id = await group(PRICE);
      expect((await call('POST', `/${id}/next`)).status).toBe(202);
      await settled(id);
      db.prompt_suggestions = [];
    }
    const id = await group(PRICE);
    const calls = generateObject.mock.calls.length;
    const res = await call('POST', `/${id}/next`);
    expect([res.status, res.body.code]).toEqual([429, 'rounds_per_day']);
    expect(generateObject.mock.calls.length).toBe(calls);
    // Refused, it waits as it was.
    expect((await offerOf(id)).groups).toHaveLength(1);
  });

  it('keeps one unwritten list a brand, and groups ten a day', async () => {
    const written = await group(PRICE);
    await call('POST', `/${written}/next`);
    await settled(written);
    const ids = [];
    for (let i = 0; i < 9; i++) {
      // Each a moment after the one before it.
      await new Promise((resolve) => setTimeout(resolve, 2));
      ids.push(await group(LEARN));
    }
    const kept = new Set(db.keyword_import_groups.map((g) => g.import_id));
    expect([...kept]).toEqual([written, ids.at(-1)]);
    expect((await call('POST', `/${ids[0]}/next`)).status).toBe(409);
    const refused = await call('POST', '/', { brandId: BRAND });
    expect([refused.status, refused.body.code]).toEqual([429, 'imports_per_day']);
  });

  it('stops at the AI budget, and the groups not written wait at their stages', async () => {
    const id = await group(LEARN, { stages: ['learn', 'compare', 'choose'] });
    reserveAiBudget.mockRejectedValue(Object.assign(new Error('spent'), { status: 429 }));
    const [boots] = (await offerOf(id)).groups;
    await call('POST', `/${id}/next`, { groups: [{ id: boots.id, stage: 'compare' }] });
    await settled(id);
    expect((await call('GET', `/${id}`)).body.import.stop_reason).toBe('ai_limit');
    expect((await offerOf(id)).groups[0]).toEqual(
      expect.objectContaining({ id: boots.id, stage: 'compare', ticked: true }),
    );
  });

  it('runs one round for two clicks at once', async () => {
    const id = await group(PRICE);
    const answers = await Promise.all([call('POST', `/${id}/next`), call('POST', `/${id}/next`)]);
    expect(answers.map((a) => a.status).sort()).toEqual([202, 409]);
    await settled(id);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(db.keyword_import_rounds).toHaveLength(1);
  });
});

describe('an import from before the step', () => {
  /** As 00666 kept it: one stage for all, one group written, two waiting. */
  function older(stage) {
    const id = uuid();
    db.keyword_imports.push({
      ...DEFAULTS.keyword_imports,
      id,
      organization_id: 'o1',
      brand_id: BRAND,
      status: 'ready',
      stage,
      stages: null,
      language: null,
      prompts_per_group: 5,
      groups: 3,
      groups_written: 1,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 864e5).toISOString(),
    });
    db.keyword_import_groups = [
      ['Tents', 'written', ['tents']],
      ['Boots', 'waiting', LEARN],
      ['Socks', 'waiting', PLAIN],
    ].map(([label, status, texts], rank) => ({
      id: uuid(),
      import_id: id,
      key: `term:${label}`,
      label,
      rank,
      status,
      size: texts.length,
      other: false,
      stage: null,
      skipped: false,
      keywords: texts.map((text) => ({ text, volume: null })),
    }));
    return id;
  }

  it('opens with its groups, and writes the next ones through the same step', async () => {
    const id = older('balanced');
    const { body } = await call('GET', `/${id}`);
    expect(body.groups).toHaveLength(3);
    expect(body.import.groups_waiting).toBe(2);
    expect(body.round.groups.map((g) => [g.label, g.stage])).toEqual([
      ['Boots', 'learn'],
      ['Socks', null],
    ]);
    const res = await call('POST', `/${id}/next`, {
      groups: body.round.groups.map((g) => ({ id: g.id, stage: g.stage })),
    });
    expect(res.status).toBe(202);
    await settled(id);
    expect(db.keyword_import_groups.map((g) => g.status)).toEqual(Array(3).fill('written'));
    expect(db.keyword_imports[0].groups_written).toBe(3);
  });

  it('keeps the one stage it was made for', async () => {
    const round = await offerOf(older('choose'));
    expect(round.stages).toEqual(['choose']);
    expect(round.groups.map((g) => g.stage)).toEqual(['choose', 'choose']);
  });
});
