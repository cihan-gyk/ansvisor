import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/supabase.js', () => ({ default: {} }));
const { AI_USAGE_FEATURES } = await import('./plan-guard.js');

/**
 * Every feature the server holds an AI call for (reserveAiBudget) is one
 * prompt_improve_usage.feature takes: the database turns the hold away
 * otherwise, and the feature works only where there is no budget (00732).
 */

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const schema = readFileSync(join(src, '../../supabase/schema.sql'), 'utf8');

/** The values the column's check allows: its last definition's. */
function allowed() {
  const last = schema.split('add constraint prompt_improve_usage_feature_check').pop();
  return new Set([...last.slice(0, last.indexOf(';')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
}

/** Each hold's feature, with its file: a literal, or a constant of that file. */
function holds() {
  const files = readdirSync(src, { recursive: true }).filter(
    (f) => f.endsWith('.js') && !f.endsWith('.test.js'),
  );
  return files.flatMap((file) => {
    const code = readFileSync(join(src, file), 'utf8');
    if (!code.includes('reserveAiBudget')) return [];
    return [
      ...code.matchAll(/\breserve(?:AiBudget)?\([^{}]*\{[^{}]*?\bfeature:\s*('?)(\w+)\1/g),
    ].map(([, quote, name]) => ({
      file,
      feature: quote ? name : code.match(new RegExp(`const ${name} = '(\\w+)'`))?.[1],
    }));
  });
}

describe('AI usage features', () => {
  it('are all allowed by prompt_improve_usage', () => {
    const found = holds();
    expect(found.map((h) => h.feature)).toEqual(
      expect.arrayContaining(['ads', 'content', 'improve', 'keyword_import', 'quality']),
    );
    const names = allowed();
    expect(found.filter((h) => !names.has(h.feature))).toEqual([]);
  });

  it('all count on the usage meter, and nothing else does', () => {
    const metered = Object.values(AI_USAGE_FEATURES)
      .flat()
      .filter((f) => f !== 'other');
    expect(metered.sort()).toEqual([...allowed()].sort());
  });
});
