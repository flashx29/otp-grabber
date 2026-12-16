import { describe, expect, it } from 'vitest';
import { baseDomain, extractCode, senderMatchesSite } from '@/utils/extract';

// Subjects + previews modelled on real verification emails (Gmail feed / Outlook bodyPreview).
const CODES: [name: string, subject: string, preview: string, code: string][] = [
  ['GitHub', '[GitHub] Please verify your device', 'Verification code: 482913 If you did not attempt to sign in...', '482913'],
  ['Google', 'Google verification code', 'G-739105 is your Google verification code.', '739105'],
  ['Microsoft', 'Microsoft account security code', 'Please use the following security code for the Microsoft account ab***@outlook.com. Security code: 5521', '5521'],
  ['Slack', 'Slack confirmation code: 4KZ-9QX', 'Your confirmation code is below — enter it in your open browser window', '4KZ-9QX'.replace('-', '')],
  ['Amazon', 'Your Amazon one-time password', 'To verify your identity, please use the following code: 318402. Amazon will never ask you', '318402'],
  ['Spaced', 'Your login code', 'Use 123 456 to sign in. It expires in 10 minutes.', '123456'],
  ['Dashed', 'Sign-in code', 'Your code is 802-117. Do not share it.', '802117'],
  ['Subject only', '384756 is your Instagram code', "Hi there, someone tried to log in to your account. If this was you, enter the code.", '384756'],
  ['Alphanumeric', 'Your verification code', 'Enter this code to continue: K7Q2XP', 'K7Q2XP'],
  ['Eight digits', 'Two-factor authentication', 'Your 2FA code is 90812234. It is valid for 5 minutes.', '90812234'],
  ['With year in text', 'Verify your email - 2026 update', 'Your verification code is 661204. © 2026 Example Inc.', '661204'],
  ['With price', 'Confirm your $1200 payment', 'Order total $1200. Your one-time code: 447120', '447120'],
  ['With time', 'Login attempt at 12:30', 'Your passcode is 9045. Sent at 12:30 from Bucharest.', '9045'],
  // Romanian
  ['RO bank', 'Cod de autentificare', 'Codul tău de autentificare este 7391. Nu îl comunica nimănui.', '7391'],
  ['RO shop', 'Confirmare comandă - cod de verificare', 'Folosește codul 552018 pentru a confirma adresa de email.', '552018'],
  ['RO eMAG-like', 'Codul de verificare', 'Cod verificare: 830114. Codul este valabil 10 minute.', '830114'],
  // Bank / SMS-forwarded style
  ['Bank 3DS', 'Secure payment authentication', 'OTP for transaction of RON 249.99 at SHOP.RO on card ending 4821 is 615902. Valid 5 min.', '615902'],
  ['SMS forward', 'SMS from +40 721 123 456', '<#> 274618 is your verification code. FA+9qCX9VSu', '274618'],
  ['Bank with phone', 'Your PIN', 'Your temporary PIN is 4471. Questions? Call tel: 0800 123 456.', '4471'],
];

const NOT_CODES: [name: string, subject: string, preview: string][] = [
  ['Newsletter', 'Our 2026 summer sale is here', 'Save up to 40% on 1200 products. Free shipping over $50.'],
  ['Receipt', 'Your receipt from Example', 'Order 2026 total $45.99 paid on 12/03.'],
  ['Meeting', 'Meeting moved to 14:30', 'Hi team, see you in room 204 at 14:30.'],
  ['Order number', 'Order confirmed', 'Thanks! We confirm your order 48213377. It ships tomorrow.'],
  ['Invoice', 'Factura ta', 'Confirmare: factura nr. 20391 a fost emisă.'],
];

describe('extractCode', () => {
  it.each(CODES)('%s', (_n, subject, preview, code) => {
    expect(extractCode(subject, preview)).toBe(code);
  });
  it.each(NOT_CODES)('ignores %s', (_n, subject, preview) => {
    expect(extractCode(subject, preview)).toBeUndefined();
  });
});

describe('baseDomain / senderMatchesSite', () => {
  it('reduces hosts to the registrable domain', () => {
    expect(baseDomain('accounts.google.com')).toBe('google.com');
    expect(baseDomain('www.github.com')).toBe('github.com');
    expect(baseDomain('login.bank.co.uk')).toBe('bank.co.uk');
  });
  it('matches sender and site', () => {
    expect(senderMatchesSite('noreply@github.com', 'github.com')).toBe(true);
    expect(senderMatchesSite('no-reply@accounts.google.com', 'myaccount.google.com')).toBe(true);
    expect(senderMatchesSite('hi@mail.stripe.com', 'dashboard.stripe.com')).toBe(true);
  });
  it('does not treat the same name on another domain as the same site', () => {
    // anyone can register these, or publish a page there
    expect(senderMatchesSite('noreply@github.com', 'evil.github.io')).toBe(false);
    expect(senderMatchesSite('noreply@github.com', 'github.co')).toBe(false);
    expect(senderMatchesSite('service@paypal.com', 'paypal.com.ro')).toBe(false);
    expect(senderMatchesSite('hi@mail.stripe.com', 'dashboard.stripe.dev')).toBe(false);
    // ...unless the remote aliases say the site really sends from there
    expect(senderMatchesSite('hi@mail.stripe.com', 'dashboard.stripe.dev', { 'stripe.dev': ['stripe.com'] })).toBe(true);
  });
  it('keeps pages on shared hosts apart', () => {
    expect(baseDomain('evil.github.io')).toBe('evil.github.io');
    expect(senderMatchesSite('a@one.github.io', 'two.github.io')).toBe(false);
  });
  it('takes more shared hosts from the config, at any depth', () => {
    expect(senderMatchesSite('noreply@newhost.app', 'evil.newhost.app')).toBe(true);
    expect(senderMatchesSite('noreply@newhost.app', 'evil.newhost.app', {}, { sharedHosts: ['newhost.app'] })).toBe(false);
    expect(baseDomain('evil.web.core.windows.net', { sharedHosts: ['web.core.windows.net'] })).toBe('evil.web.core.windows.net');
    // the built-in list still applies whatever the config says
    expect(baseDomain('evil.github.io', { sharedHosts: [] })).toBe('evil.github.io');
  });
  it('takes more country suffixes from the config', () => {
    expect(baseDomain('login.bank.ltd.uk')).toBe('ltd.uk');
    expect(baseDomain('login.bank.ltd.uk', { countrySuffixes: ['ltd'] })).toBe('bank.ltd.uk');
    expect(baseDomain('login.bank.co.uk', { countrySuffixes: [] })).toBe('bank.co.uk'); // built-ins stay
  });
  it('flags other and look-alike senders', () => {
    expect(senderMatchesSite('noreply@github.com', 'gitlab.com')).toBe(false);
  });
  it('matches the same name on .com and a country domain', () => {
    expect(senderMatchesSite('notifications@example.com', 'www.example.ro')).toBe(true);
    expect(senderMatchesSite('account-update@amazon.com', 'www.amazon.co.uk')).toBe(true);
    expect(senderMatchesSite('noreply@mail.emag.ro', 'emag.com')).toBe(true); // other way round
    expect(senderMatchesSite('noreply@example.de', 'example.ro')).toBe(false); // two countries: alias
    expect(senderMatchesSite('noreply@github.com', 'github.io')).toBe(false); // vanity endings
    expect(senderMatchesSite('noreply@github.com', 'github.co')).toBe(false);
    expect(senderMatchesSite('noreply@github.com', 'github.ai')).toBe(false);
    expect(senderMatchesSite('noreply@github.com', 'github.pw')).toBe(false);
    expect(senderMatchesSite('service@paypal.com', 'paypal.com.ro')).toBe(false);
    expect(senderMatchesSite('noreply@ing.com', 'ing.ro')).toBe(false); // name too short
    expect(senderMatchesSite('noreply@example.com', 'example.github.io')).toBe(false); // shared host
    expect(senderMatchesSite('security@github-verify.com', 'github.com')).toBe(false);
    expect(senderMatchesSite('noreply@github.com', undefined)).toBe(false);
    expect(senderMatchesSite('broken', 'github.com')).toBe(false);
  });
  it('reads the sender domain after the last @', () => {
    expect(senderMatchesSite('"a@github.com"@evil.com', 'github.com')).toBe(false);
    expect(senderMatchesSite('"a@github.com"@evil.com', 'evil.com')).toBe(true);
  });
  it('keeps pages anyone can make apart from the company that hosts them', () => {
    expect(senderMatchesSite('no-reply@google.com', 'accounts.google.com')).toBe(true);
    expect(senderMatchesSite('no-reply@google.com', 'docs.google.com')).toBe(false);
    expect(senderMatchesSite('no-reply@tumblr.com', 'www.tumblr.com')).toBe(true);
    expect(senderMatchesSite('no-reply@tumblr.com', 'evil.tumblr.com')).toBe(false);
  });
});

describe('cut-off previews', () => {
  // Outlook's 255-character preview cut Northwind's "730264" to "73026".
  const subject = 'Northwind: confirmă adresa de email';
  const full =
    'Northwind Îți mulțumim că ți-ai creat un cont. Ca să îl poți folosi, confirmă adresa de email cu butonul de mai jos: Confirmă adresa Codul de verificare: 730264 Sau deschide acest link în browser: https://northwind.example/confirm';

  it('finds the code in the full text', () => {
    expect(extractCode(subject, full, undefined, false)).toBe('730264');
  });

  it('never returns a code cut by the end of the preview', () => {
    const cut = full.slice(0, full.indexOf('730264') + 5); // "... verificare: 73026"
    expect(extractCode(subject, cut, undefined, true)).toBeUndefined();
    expect(extractCode(subject, `${cut.padStart(255, 'x ')}`)).toBeUndefined(); // guessed: at the 255 limit
    expect(extractCode('Code', 'Your verification code is 7302…')).toBeUndefined();
  });

  it('still accepts a short preview that simply ends with the code', () => {
    expect(extractCode('Sign in', 'Your verification code is 482913')).toBe('482913');
  });
});
