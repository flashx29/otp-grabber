import { describe, expect, it } from 'vitest';
import { fillTarget, findTarget, OTP_THRESHOLD, otpScore, otpTargetFor, setSiteSelectors, splitGroup, targetAt } from '@/utils/otpField';

function input(html: string) {
  document.body.innerHTML = html;
  return document.querySelector('input') as HTMLInputElement;
}

describe('otpScore', () => {
  const OTP: [string, string][] = [
    ['autocomplete', '<input autocomplete="one-time-code">'],
    ['8-digit code field with a pattern', '<input id="otp-code-input" name="otpCode" type="tel" maxlength="8" pattern="\\d{8}">'],
    ['verification code label', '<label for="c">Verification code</label><input id="c">'],
    ['aria-label', '<input aria-label="Enter 2FA code" inputmode="numeric">'],
    ['Romanian', '<label for="c">Cod de verificare</label><input id="c" maxlength="6">'],
    ['weak name + page context', '<h1>Enter the code we sent to your email</h1><input name="code" maxlength="6" inputmode="numeric">'],
  ];
  it.each(OTP)('detects %s', (_n, html) => {
    expect(otpScore(input(html))).toBeGreaterThanOrEqual(OTP_THRESHOLD);
  });

  const NOT_OTP: [string, string][] = [
    ['promo code', '<input name="promoCode" maxlength="8">'],
    ['zip code', '<input name="zipCode" maxlength="5" inputmode="numeric">'],
    ['password', '<input type="password" name="password">'],
    ['email', '<input type="email" name="email">'],
    ['card cvv', '<input name="cvvCode" maxlength="4" inputmode="numeric">'],
    ['plain search', '<input name="q">'],
    ['hidden', '<input autocomplete="one-time-code" style="display:none">'],
    ['disabled', '<input autocomplete="one-time-code" disabled>'],
  ];
  it.each(NOT_OTP)('ignores %s', (_n, html) => {
    expect(otpScore(input(html))).toBeLessThan(OTP_THRESHOLD);
  });
});

describe('split boxes', () => {
  const boxes = (n: number) =>
    `<div class="otp">${Array.from({ length: n }, () => '<input maxlength="1">').join('')}</div>`;

  it('groups 6 single-character inputs', () => {
    document.body.innerHTML = boxes(6);
    const first = document.querySelector('input')!;
    expect(splitGroup(first)).toHaveLength(6);
    expect(otpTargetFor(first)?.type).toBe('multi');
  });

  it('ignores 2 boxes', () => {
    document.body.innerHTML = boxes(2);
    expect(splitGroup(document.querySelector('input')!)).toBeUndefined();
  });

  it('fills one character per box and fires input events', () => {
    document.body.innerHTML = boxes(6);
    let events = 0;
    document.addEventListener('input', () => events++);
    const t = findTarget(null)!;
    expect(fillTarget(t, '482913')).toBe(true);
    expect([...document.querySelectorAll('input')].map((i) => i.value).join('')).toBe('482913');
    expect(events).toBe(6);
  });
});

describe('findTarget / fillTarget', () => {
  it('picks the OTP field over other inputs when nothing is focused', () => {
    document.body.innerHTML = '<input name="email" type="email"><input name="otp" maxlength="6">';
    const t = findTarget(null);
    expect(t?.type === 'single' && t.input.name).toBe('otp');
  });

  it('prefers the focused code field over another code field', () => {
    document.body.innerHTML = '<input name="otp"><input name="otp2" autocomplete="one-time-code">';
    const first = document.querySelector<HTMLInputElement>('[name=otp]')!;
    const t = findTarget(first);
    expect(t?.type === 'single' && t.input).toBe(first);
  });

  it('does not put the code in a focused field that is not a code field when the page has one', () => {
    document.body.innerHTML = '<input name="otp"><input name="q">';
    const search = document.querySelector<HTMLInputElement>('[name=q]')!;
    const t = findTarget(search);
    expect(t?.type === 'single' && t.input.name).toBe('otp');
  });

  it('right-click: the clicked field is the target even next to a real code field', () => {
    document.body.innerHTML = '<input name="otp"><input name="q">';
    const clicked = document.querySelector<HTMLInputElement>('[name=q]')!;
    const t = targetAt(clicked);
    expect(t.type === 'single' && t.input).toBe(clicked);
  });

  it('uses the focused field when the page has no recognisable code field', () => {
    document.body.innerHTML = '<input name="field7"><input type="email" name="email">';
    const odd = document.querySelector<HTMLInputElement>('[name=field7]')!;
    const t = findTarget(odd);
    expect(t?.type === 'single' && t.input).toBe(odd);
  });

  it('finds a code field inside a web component', () => {
    document.body.innerHTML = '<input name="q"><x-login></x-login>';
    const root = document.querySelector('x-login')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<input name="otp" maxlength="6">';
    const t = findTarget(null);
    expect(t?.type === 'single' && t.input.name).toBe('otp');
  });

  it('returns nothing on a page without code fields', () => {
    document.body.innerHTML = '<input name="q"><input type="email" name="email">';
    expect(findTarget(null)).toBeUndefined();
  });

  it('fills a single field', () => {
    const el = input('<input name="otp">');
    expect(fillTarget({ type: 'single', input: el }, '739105')).toBe(true);
    expect(el.value).toBe('739105');
  });
});

describe('site rules (remote selectors)', () => {
  it('treat a field the heuristics miss as the code field', () => {
    document.body.innerHTML = '<input name="q"><input id="weird" name="field7">';
    expect(findTarget(null)).toBeUndefined();
    setSiteSelectors(['#weird']);
    const t = findTarget(null);
    expect(t?.type === 'single' && t.input.id).toBe('weird');
    const el = document.querySelector<HTMLInputElement>('#weird')!;
    expect(otpTargetFor(el)?.type).toBe('single');
    setSiteSelectors([]);
  });

  it('ignore invalid selectors', () => {
    document.body.innerHTML = '<input name="otp">';
    setSiteSelectors(['::bad((']);
    const t = findTarget(null);
    expect(t?.type === 'single' && t.input.name).toBe('otp');
    setSiteSelectors([]);
  });
});
