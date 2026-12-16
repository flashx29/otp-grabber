import { describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { CONFIG_KEY, DEFAULT_CONFIG, getRemoteConfig, hostInList, parseConfig, selectorsFor, versionLess } from '@/utils/remoteConfig';
import { senderMatchesSite } from '@/utils/extract';
import { pickCode, type FoundCode } from '@/utils/codes';

describe('parseConfig', () => {
  it('rejects non-objects and unknown schema versions', () => {
    expect(parseConfig(null)).toBeUndefined();
    expect(parseConfig('x')).toBeUndefined();
    expect(parseConfig({ schema: 2 })).toBeUndefined();
  });

  it('fills defaults for a minimal config', () => {
    expect(parseConfig({ schema: 1 })).toEqual(DEFAULT_CONFIG);
  });

  it('keeps valid entries and drops malformed ones', () => {
    const cfg = parseConfig({
      schema: 1,
      features: { suggest: false, outlook: 'nope' },
      minVersion: '1.2.0',
      updateMessage: 'Please update',
      disabledSites: ['Example.com', 'not a host', 42, 'bank.co.uk'],
      senderAliases: { 'x.com': ['twitter.com', 'bad host'], 'bad host': ['a.com'], 'y.com': [] },
      siteRules: [{ host: 'shop.ro', otpSelector: '#code' }, { host: 'shop.ro' }, { otpSelector: 'x' }],
      sharedHosts: ['NewHost.app', 'not a host', 7],
    })!;
    expect(cfg.sharedHosts).toEqual(['newhost.app']);
    expect(cfg.features).toEqual({ suggest: false, outlook: true });
    expect(cfg.minVersion).toBe('1.2.0');
    expect(cfg.updateMessage).toBe('Please update');
    expect(cfg.disabledSites).toEqual(['example.com', 'bank.co.uk']);
    expect(cfg.senderAliases).toEqual({ 'x.com': ['twitter.com'] });
    expect(cfg.siteRules).toEqual([{ host: 'shop.ro', otpSelector: '#code' }]);
  });

  it('drops a bad minVersion and over-long strings', () => {
    const cfg = parseConfig({ schema: 1, minVersion: 'latest', updateMessage: 'x'.repeat(201) })!;
    expect(cfg.minVersion).toBeNull();
    expect(cfg.updateMessage).toBeNull();
  });
});

describe('getRemoteConfig', () => {
  it('returns defaults when nothing is stored', async () => {
    fakeBrowser.reset();
    expect(await getRemoteConfig()).toEqual(DEFAULT_CONFIG);
  });

  it('returns the stored copy', async () => {
    fakeBrowser.reset();
    await browser.storage.local.set({ [CONFIG_KEY]: { ...DEFAULT_CONFIG, disabledSites: ['a.com'] } });
    expect((await getRemoteConfig()).disabledSites).toEqual(['a.com']);
  });
});

describe('helpers', () => {
  it('hostInList matches subdomains, not look-alikes', () => {
    expect(hostInList('login.example.com', ['example.com'])).toBe(true);
    expect(hostInList('EXAMPLE.com', ['example.com'])).toBe(true);
    expect(hostInList('notexample.com', ['example.com'])).toBe(false);
  });

  it('versionLess compares numerically', () => {
    expect(versionLess('0.1.9', '0.2.0')).toBe(true);
    expect(versionLess('0.10.0', '0.9.0')).toBe(false);
    expect(versionLess('1.0', '1.0.0')).toBe(false);
    expect(versionLess('1.0.0', '1.0.1')).toBe(true);
  });

  it('selectorsFor picks rules for the host and its subdomains', () => {
    const cfg = { ...DEFAULT_CONFIG, siteRules: [{ host: 'shop.ro', otpSelector: '#a' }, { host: 'other.ro', otpSelector: '#b' }] };
    expect(selectorsFor('www.shop.ro', cfg)).toEqual(['#a']);
  });
});

describe('sender aliases', () => {
  it('match a sender domain listed for the site', () => {
    expect(senderMatchesSite('info@twitter.com', 'x.com')).toBe(false);
    expect(senderMatchesSite('info@twitter.com', 'x.com', { 'x.com': ['twitter.com'] })).toBe(true);
    expect(senderMatchesSite('info@mail.twitter.com', 'login.x.com', { 'x.com': ['twitter.com'] })).toBe(true);
  });

  it('are used by pickCode', () => {
    const c = (id: string, sender: string): FoundCode => ({
      id, code: '123456', sender, senderName: '', subject: '', receivedAt: 1000,
    });
    const codes = [c('a', 'x@other.com'), c('b', 'info@twitter.com')];
    expect(pickCode(codes, 'x.com', 0)?.matched).toBe(false);
    expect(pickCode(codes, 'x.com', 0, { 'x.com': ['twitter.com'] })).toEqual({ code: codes[1], matched: true });
  });
});

import { emailRules, extractCode } from '@/utils/extract';
import { otpScore, OTP_THRESHOLD, setFieldRules, splitGroup } from '@/utils/otpField';
import { numbers, safePattern } from '@/utils/remoteConfig';

describe('detection rules from the config', () => {
  it('safePattern rejects nested quantifiers, broken regexes, and code patterns without a group', () => {
    expect(safePattern('(a+)+$')).toBeUndefined();
    expect(safePattern('(\\d{2})*x')).toBeUndefined();
    expect(safePattern('a)|(b')).toBeUndefined();
    expect(safePattern('\\d{6}', { needsGroup: true })).toBeUndefined();
    expect(safePattern('(\\d*)', { needsGroup: true })).toBeUndefined(); // matches empty
    expect(safePattern('(\\d{6})', { needsGroup: true })).toBe('(\\d{6})');
    expect(safePattern('one ?time')).toBe('one ?time');
  });

  it('parses the email and field sections and drops bad entries', () => {
    const cfg = parseConfig({
      schema: 1,
      email: { keywords: ['Código', 'x'.repeat(50), 3], codePatterns: ['(a+)+', 'CODE-(\\d{4})'], minScore: 999 },
      field: { strong: ['clave'], threshold: 70 },
    })!;
    expect(cfg.email).toEqual({ ...DEFAULT_CONFIG.email, keywords: ['código'], codePatterns: ['CODE-(\\d{4})'] });
    expect(cfg.field).toEqual({ ...DEFAULT_CONFIG.field, strong: ['clave'], threshold: 70 });
  });

  it('remote keywords and patterns change what extractCode finds', () => {
    expect(extractCode('Tu código', '839201')).toBeUndefined();
    const rules = emailRules({ ...DEFAULT_CONFIG.email, keywords: ['código'] });
    expect(extractCode('Tu código', '839201', rules)).toBe('839201');
    const custom = emailRules({ ...DEFAULT_CONFIG.email, codePatterns: ['REF-(\\d{4})'] });
    expect(extractCode('Your verification code', 'REF-7731', custom)).toBe('7731');
  });

  it('remote score points change the result', () => {
    // 6 digits (+3) with no keyword: below the minimum of 5
    expect(extractCode('Hello', '839201')).toBeUndefined();
    const generous = emailRules({ ...DEFAULT_CONFIG.email, scores: { sixDigits: 6 } });
    expect(extractCode('Hello', '839201', generous)).toBe('839201');
    const strict = emailRules({ ...DEFAULT_CONFIG.email, scores: { keyword: 1 } });
    expect(extractCode('Your code', 'is ready 4821', strict)).toBeUndefined();
  });

  it('parses score overrides and drops out-of-range ones', () => {
    const cfg = parseConfig({ schema: 1, email: { scores: { keyword: 8, year: -500, keywordBefore: 120, bogus: 1 } } })!;
    expect(cfg.email.scores).toEqual({ keyword: 8, keywordBefore: 120 });
  });

  it('remote field words change which inputs count as code fields', () => {
    document.body.innerHTML = '<input name="clave" maxlength="6" inputmode="numeric">';
    const el = document.querySelector('input')!;
    expect(otpScore(el)).toBeLessThan(OTP_THRESHOLD);
    setFieldRules({ ...DEFAULT_CONFIG.field, strong: ['clave'] });
    expect(otpScore(el)).toBeGreaterThanOrEqual(OTP_THRESHOLD);
    setFieldRules();
    expect(otpScore(el)).toBeLessThan(OTP_THRESHOLD);
  });
});

describe('numbers, words and shapes from the config', () => {
  it('keeps numbers inside their limits and drops the rest', () => {
    const cfg = parseConfig({
      schema: 1,
      timing: { codeMaxAgeMinutes: 15, searchEverySeconds: 0, popupEverySeconds: '5', bogus: 3 },
      mail: { outlookMessages: 500, gmailAccounts: 2 },
      ui: { popupCodes: 5, dropdownMinWidth: 400, dropdownMaxWidth: 300 },
    })!;
    expect(cfg.timing).toEqual({ codeMaxAgeMinutes: 15 });
    expect(cfg.mail).toEqual({ gmailAccounts: 2 });
    expect(cfg.ui).toEqual({ popupCodes: 5 }); // min > max: both widths dropped
    const n = numbers(cfg);
    expect(n.timing.codeMaxAgeMinutes).toBe(15);
    expect(n.timing.searchEverySeconds).toBe(5); // built-in
    expect(n.mail.outlookMessages).toBe(15);
    expect(numbers().ui.popupCodes).toBe(3);
  });

  it('remote context words change what counts as an order number or a lead-in', () => {
    expect(extractCode('Bestellung bestätigt', 'Ihre Bestellung 48213377: code folgt')).toBe('48213377');
    const de = emailRules({ ...DEFAULT_CONFIG.email, orderWords: ['bestellung'] });
    expect(extractCode('Bestellung bestätigt', 'Ihre Bestellung 48213377: code folgt', de)).toBeUndefined();
    expect(emailRules({ ...DEFAULT_CONFIG.email, leadInWords: ['clave'] }).leadIn.test('tu clave es: ')).toBe(false);
    expect(emailRules({ ...DEFAULT_CONFIG.email, leadInWords: ['clave'], leadInLinks: ['es'] }).leadIn.test('tu clave es ')).toBe(true);
  });

  it('remote field points and shape change detection', () => {
    document.body.innerHTML = '<input name="code" maxlength="6" inputmode="numeric">'; // weak 25 + 15 + 10 = 50
    const el = document.querySelector('input')!;
    expect(otpScore(el)).toBeGreaterThanOrEqual(OTP_THRESHOLD);
    setFieldRules({ ...DEFAULT_CONFIG.field, scores: { weak: 10 } });
    expect(otpScore(el)).toBeLessThan(OTP_THRESHOLD);
    setFieldRules({ ...DEFAULT_CONFIG.field, shape: { lengthMin: 8 } });
    expect(otpScore(el)).toBeLessThan(OTP_THRESHOLD);
    setFieldRules();

    const cfg = parseConfig({ schema: 1, field: { scores: { strong: 80, weak: 500, nope: 1 }, shape: { splitMin: 9, splitMax: 3, lengthMax: 12 } } })!;
    expect(cfg.field.scores).toEqual({ strong: 80 });
    expect(cfg.field.shape).toEqual({ lengthMax: 12 }); // min > max: both dropped
  });

  it('three boxes are a split code field once the config says so', () => {
    document.body.innerHTML = '<div><input maxlength="1"><input maxlength="1"><input maxlength="1"></div>';
    const first = document.querySelector('input')!;
    expect(splitGroup(first)).toBeUndefined();
    setFieldRules({ ...DEFAULT_CONFIG.field, shape: { splitMin: 3 } });
    expect(splitGroup(first)).toHaveLength(3);
    setFieldRules();
  });

  it('parses country suffixes', () => {
    expect(parseConfig({ schema: 1, countrySuffixes: ['LTD', 'x', 'not ok', 4] })!.countrySuffixes).toEqual(['ltd']);
  });
});

describe('review fixes', () => {
  it('safePattern rejects patterns that can freeze a page', () => {
    for (const p of ['((a+))+$', '(a|a)*$', '\\d*\\d*\\d*\\d*x', '([)]a+)+', '(\\d{3}){2}', 'a{0,1000}b'])
      expect(safePattern(p), p).toBeUndefined();
  });

  it('safePattern rejects chains of optional parts', () => {
    for (const p of ['\\w{0,20}\\w{0,20}\\w{0,20}\\w{0,20}\\w{0,20}\\w{0,20}!', `${'a?'.repeat(12)}${'a'.repeat(12)}`])
      expect(safePattern(p), p).toBeUndefined();
    // lazy quantifiers and "(?" groups are not optional parts
    expect(safePattern('(?:ab)?c+?d')).toBe('(?:ab)?c+?d');
  });

  it('drops a site with an implausibly long list of sender aliases', () => {
    const many = Array.from({ length: 11 }, (_, i) => `sender${i}.com`);
    const cfg = parseConfig({ schema: 1, senderAliases: { 'evil.com': many, 'x.com': ['twitter.com'] } })!;
    expect(cfg.senderAliases).toEqual({ 'x.com': ['twitter.com'] });
  });

  it('safePattern rejects named groups and backreferences but allows lookbehind', () => {
    expect(safePattern('(?<n>otp)')).toBeUndefined();
    expect(safePattern('(a)\\1')).toBeUndefined();
    expect(safePattern('(?<![a-z])otp')).toBe('(?<![a-z])otp');
    expect(safePattern('cod ?(de )?(verificare|confirmare)')).toBe('cod ?(de )?(verificare|confirmare)');
  });

  it('the built-in code pattern still passes the check', () => {
    const builtIn = emailRules().candidates[0]!.source;
    expect(safePattern(builtIn, { needsGroup: true, maxUnbounded: 2 })).toBe(builtIn);
  });

  it('two unbounded repeats pass only in separate lookaheads', () => {
    expect(safePattern('([A-Z]+[A-Z]+!)', { needsGroup: true, maxUnbounded: 2 })).toBeUndefined();
    expect(safePattern('(?=[A-Z]*[A-Z]*!)(\\d{6})', { needsGroup: true, maxUnbounded: 2 })).toBeUndefined();
    expect(safePattern('(?=[A-Z]*\\d)([A-Z]+)', { needsGroup: true, maxUnbounded: 2 })).toBeUndefined();
  });

  it('field patterns are case-insensitive', () => {
    document.body.innerHTML = '<input name="clave" maxlength="6" inputmode="numeric">';
    setFieldRules({ ...DEFAULT_CONFIG.field, strong: ['CLAVE'] });
    expect(otpScore(document.querySelector('input')!)).toBeGreaterThanOrEqual(OTP_THRESHOLD);
    setFieldRules();
  });

  it('a keyword next to a digit still counts (as before)', () => {
    expect(extractCode('Your pin4821 reset', 'use 739105')).toBe('739105');
  });
});
