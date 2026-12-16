// Run with OTPG_DEFAULTS=<path to a full rules file (JSON)> to check that its
// values match the built-in rules (skipped otherwise).
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, FIELD_SHAPE, numbers, parseConfig } from '@/utils/remoteConfig';
import { FIELD_POINTS } from '@/utils/otpField';
import { emailRules, extractCode } from '@/utils/extract';

const path = process.env.OTPG_DEFAULTS;
describe.skipIf(!path)('rules file defaults', () => {
  it('survive parsing unchanged and behave like the built-ins', () => {
    const raw = JSON.parse(fs.readFileSync(path!, 'utf8'));
    const cfg = parseConfig(raw)!;
    expect(cfg.email.keywords).toEqual(raw.email.keywords);
    expect(cfg.email.codePatterns).toEqual(raw.email.codePatterns);
    expect(cfg.email.scores).toEqual(raw.email.scores);
    expect(emailRules(cfg.email).points).toEqual(emailRules().points); // same values as built in
    for (const k of ['strong', 'weak', 'negative', 'pageContext'] as const) expect(cfg.field[k]).toEqual(raw.field[k]);
    // numbers, points, shapes and context words: the same values as built in
    expect(numbers(cfg)).toEqual(numbers());
    for (const s of ['timing', 'mail', 'ui'] as const) expect(Object.keys(raw[s]).sort()).toEqual(Object.keys(numbers()[s]).sort());
    expect(cfg.field.scores).toEqual(FIELD_POINTS);
    expect(cfg.field.shape).toEqual(Object.fromEntries(Object.entries(FIELD_SHAPE).map(([k, [v]]) => [k, v])));
    for (const k of ['leadIn', 'phone', 'order'] as const) expect(emailRules(cfg.email)[k].source).toBe(emailRules()[k].source);
    for (const k of ['leadInWords', 'leadInLinks', 'phoneWords', 'orderWords'] as const) expect(cfg.email[k]).toEqual(raw.email[k]);
    expect(cfg.countrySuffixes).toEqual(DEFAULT_CONFIG.countrySuffixes);
    const rules = emailRules(cfg.email);
    const samples: [string, string][] = [['Your code', 'G-739105'], ['Slack', 'code 4KZ-9QX'], ['Shipping 2024', 'pinned 123456']];
    for (const [s, p] of samples)
      expect(extractCode(s, p, rules)).toBe(extractCode(s, p));
  });
});
