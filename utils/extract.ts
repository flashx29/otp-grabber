// Finds a one-time code in an email's subject + preview text.
// The lists below are the built-in rules; the remote config ("email" section) can replace them.
import type { RemoteConfig, ScoreKey } from './remoteConfig';

const KEYWORDS = [
  'otp', 'one-time', 'one time', 'verification', 'verify', 'code', 'passcode', 'pin',
  'sign-in', 'sign in', 'login', 'log in', '2fa', 'two-factor', 'security', 'confirm',
  // Romanian
  'cod', 'verificare', 'autentificare', 'confirmare',
];

const WHOLE_WORDS = ['pin', 'otp'];
const MIN_SCORE = 5;
const SCORES: Record<ScoreKey, number> = {
  keyword: 5,
  keywordBefore: 80,
  keywordAfter: 40,
  leadIn: 10,
  sixDigits: 3,
  year: -12,
  numberContext: -10,
  phoneContext: -10,
};

// Also accepts a one-letter prefix like Google's "G-739105", and Slack-style "4KZ-9QX".
const CANDIDATE_SRC =
  /(?:(?<![\w-])|(?<=(?<![\w-])[A-Z]-))(\d{3}[ -]\d{3}|\d{4,8}|(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])(?:[A-Z0-9]{3}-[A-Z0-9]{3}|[A-Z0-9]{6,8}))(?![\w-])/.source;

// Words around a number that say what it is. Each list can be replaced by the remote config.
const LEAD_IN_WORDS = ['code', 'cod', 'otp', 'pin', 'passcode']; // "code is 123456"
const LEAD_IN_LINKS = ['is', 'este']; // "code IS 123456"
const PHONE_WORDS = ['tel', 'phone', 'telefon'];
// order / invoice / tracking numbers ("Order 48213377 confirmed") are not codes
const ORDER_WORDS = [
  'order', 'invoice', 'receipt', 'booking', 'reservation', 'ticket', 'tracking', 'awb',
  'comanda', 'comandă', 'factura', 'factură', 'rezervare',
];

export interface EmailRules {
  keywords: RegExp[];
  candidates: RegExp[];
  /** Tested against the text just before a candidate. */
  leadIn: RegExp;
  phone: RegExp;
  order: RegExp;
  minScore: number;
  points: Record<ScoreKey, number>;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Compiles the email rules, using the built-in ones for anything the config leaves empty. */
export function emailRules(cfg?: RemoteConfig['email']): EmailRules {
  const words = cfg?.keywords.length ? cfg.keywords : KEYWORDS;
  const whole = cfg?.wholeWords.length ? cfg.wholeWords : WHOLE_WORDS;
  const patterns = cfg?.codePatterns.length ? cfg.codePatterns : [CANDIDATE_SRC];
  const alt = (remote: string[] | undefined, builtIn: string[]) => (remote?.length ? remote : builtIn).map(escape).join('|');
  return {
    leadIn: new RegExp(`(${alt(cfg?.leadInWords, LEAD_IN_WORDS)})\\s*(${alt(cfg?.leadInLinks, LEAD_IN_LINKS)}|:)?\\s*$`, 'iu'),
    phone: new RegExp(`(\\+|${alt(cfg?.phoneWords, PHONE_WORDS)})\\W*$`, 'iu'),
    order: new RegExp(`(${alt(cfg?.orderWords, ORDER_WORDS)})\\W*(no|nr|number|num[aă]r|id)?\\W*$`, 'iu'),
    // Whole-word start, so "shipping" doesn't count as "pin" (but Romanian "codul" still counts as "cod").
    keywords: words.map((k) => new RegExp(`(?<!\\p{L})${escape(k)}${whole.includes(k) ? '(?!\\p{L})' : ''}`, 'u')),
    candidates: patterns.map((p) => new RegExp(p, 'g')),
    minScore: cfg?.minScore ?? MIN_SCORE,
    points: { ...SCORES, ...cfg?.scores },
  };
}

const BUILT_IN = emailRules();

function score(text: string, index: number, raw: string, rules: EmailRules): number {
  const p = rules.points;
  const lower = text.toLowerCase();
  const window = lower.slice(Math.max(0, index - p.keywordBefore), index + raw.length + p.keywordAfter);
  let s = 0;
  for (const k of rules.keywords) if (k.test(window)) s += p.keyword;
  if (rules.leadIn.test(text.slice(Math.max(0, index - 25), index))) s += p.leadIn;
  const digits = raw.replace(/\D/g, '');
  if (/^\d+$/.test(raw) && digits.length === 6) s += p.sixDigits;
  // Penalties: years, times, dates, money, phone-ish context
  if (/^(19|20)\d{2}$/.test(raw)) s += p.year;
  const before = text.slice(Math.max(0, index - 2), index);
  const after = text.slice(index + raw.length, index + raw.length + 2);
  // part of a decimal / time / date / price / percentage, e.g. 45.99, 12:30, $1200, 15%
  if (/[$€£]\s?$|\d[.,:/]$/.test(before) || /^[.,:/]\d|^\s?%/.test(after)) s += p.numberContext;
  if (rules.phone.test(text.slice(Math.max(0, index - 12), index))) s += p.phoneContext;
  if (rules.order.test(text.slice(Math.max(0, index - 24), index))) s += p.numberContext;
  return s;
}

/** A preview that probably stops mid-text: it ends in "…"/"...", or is at Outlook's 255-character limit. */
const looksCut = (preview: string) => /(\.{3}|…)\s*$/.test(preview) || preview.length >= 250;

export function extractCode(
  subject: string,
  preview: string,
  rules: EmailRules = BUILT_IN,
  /** Is `preview` cut off? Unset = guess. */
  previewCut?: boolean,
): string | undefined {
  const head = `${subject} \n `;
  const text = `${head}${preview}`.slice(0, 5000); // bounded input for remote patterns
  const cut = (previewCut ?? looksCut(preview)) && text.length === head.length + preview.length;
  let best: { code: string; s: number } | undefined;
  for (const re of rules.candidates) {
    for (const m of text.matchAll(re)) {
      const raw = m[1] ?? '';
      if (!raw) continue;
      const at = (m.index ?? 0) + Math.max(0, m[0].indexOf(raw));
      // A code running into the end of a cut-off preview may be missing digits ("730264" -> "73026"): skip it.
      if (cut && at >= head.length && /^\s*(\.{3}|…)?\s*$/.test(text.slice(at + raw.length))) continue;
      const s = score(text, at, raw, rules);
      if (!best || s > best.s) best = { code: raw.replace(/[ -]/g, ''), s };
    }
  }
  return best && best.s >= rules.minScore ? best.code : undefined;
}

// Domains where anyone can publish a page under their own subdomain: "evil.github.io" must not
// count as GitHub. Treated like "co.uk": the name in front is part of the site.
// The remote config ("sharedHosts") can add to this list, never take away from it.
// Same for COUNTRY_SUFFIXES ("countrySuffixes"): "co" in "bank.co.uk".
const COUNTRY_SUFFIXES = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'];

/** Additions from the remote config to the two built-in lists. */
export interface DomainRules {
  sharedHosts?: string[];
  countrySuffixes?: string[];
}
const SHARED_HOSTS = new Set([
  'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'r2.dev', 'vercel.app', 'netlify.app', 'web.app',
  'firebaseapp.com', 'appspot.com', 'herokuapp.com', 'azurewebsites.net', 'cloudfront.net', 'amazonaws.com',
  'blogspot.com', 'wordpress.com', 'wixsite.com', 'weebly.com', 'webflow.io', 'myshopify.com', 'glitch.me',
  'onrender.com', 'fly.dev', 'surge.sh', 'repl.co', 'replit.app', 'ngrok.io', 'ngrok.app', 'ngrok-free.app',
  'tumblr.com', 'notion.site', 'carrd.co', 'framer.app', 'framer.website', 'square.site',
  'azurestaticapps.net', 'trycloudflare.com', 'deno.dev', 'hf.space', 'streamlit.app', 'lovable.app',
  // Pages and forms made by anyone, on a company's own domain.
  'docs.google.com', 'sites.google.com', 'script.google.com',
]);

/** "accounts.google.com" -> "google.com", "login.bank.co.uk" -> "bank.co.uk", "me.github.io" -> "me.github.io" */
export function baseDomain(host: string, more: DomainRules = {}): string {
  const parts = host.toLowerCase().replace(/^www\./, '').split('.');
  // Longest shared host the name ends with (they can be any depth, e.g. "web.core.windows.net").
  for (let i = 0; i < parts.length; i++) {
    const suffix = parts.slice(i).join('.');
    if (SHARED_HOSTS.has(suffix) || more.sharedHosts?.includes(suffix)) return parts.slice(Math.max(0, i - 1)).join('.');
  }
  const [second = '', tld = ''] = parts.slice(-2);
  const twoLevel =
    parts.length > 2 && /^[a-z]{2}$/.test(tld) && (COUNTRY_SUFFIXES.includes(second) || !!more.countrySuffixes?.includes(second));
  return parts.slice(twoLevel ? -3 : -2).join('.');
}

// Two-letter endings sold worldwide as "cool" domains rather than used as a country's site
// (github.io, startup.ai, paypal.co), so a brand there is not the company's country site.
const VANITY_TLDS = new Set([
  // Cheap or free for anyone, rarely a company's country site.
  'cf', 'ga', 'gq', 'ml', 'pw', 'su', 'tk',
  'ac', 'ai', 'cc', 'co', 'fm', 'gg', 'gl', 'im', 'io', 'la', 'ly', 'me', 'sh', 'so', 'to', 'tv', 'vc', 'ws',
]);

/** "amazon.co.uk" -> ["amazon", "co.uk"] */
function brandAndEnding(base: string): [string, string] {
  const i = base.indexOf('.');
  return [base.slice(0, i), base.slice(i + 1)];
}

/** A country's own ending: "ro", "de", "co.uk" (not vanity ones like "io" or "co"). */
function isCountryEnding(ending: string): boolean {
  return /^([a-z]{2}|co\.[a-z]{2})$/.test(ending) && !VANITY_TLDS.has(ending);
}

/** Same name on .com and a country domain (amazon.com / amazon.de), at least 4 letters. */
function sameBrandComAndCountry(a: string, b: string): boolean {
  const [brandA, endA] = brandAndEnding(a);
  const [brandB, endB] = brandAndEnding(b);
  if (brandA !== brandB || brandA.length < 4) return false;
  return (endA === 'com' && isCountryEnding(endB)) || (endB === 'com' && isCountryEnding(endA));
}

/**
 * Does the sender's domain belong to the site? Same domain, or the same name on .com and a country
 * domain (a shop on brand.ro often mails from brand.com). That last part is a deliberate trade-off:
 * someone else could own the country domain. Other look-alikes (amazon.io, amazon.co) never match;
 * other senders need a remote alias.
 */
export function senderMatchesSite(
  senderEmail: string,
  siteHost?: string,
  /** site domain -> other domains its code emails come from (e.g. "x.com" -> ["twitter.com"]) */
  aliases: Record<string, string[]> = {},
  more: DomainRules = {},
): boolean {
  if (!siteHost) return false;
  // After the last "@": a quoted name may contain one too ("a@github.com"@evil.com).
  const at = senderEmail.lastIndexOf('@');
  const senderDomain = at < 0 ? '' : senderEmail.slice(at + 1).toLowerCase();
  if (!senderDomain) return false;
  const a = baseDomain(senderDomain, more);
  const b = baseDomain(siteHost, more);
  if (a === b || sameBrandComAndCountry(a, b)) return true;
  return (aliases[b] ?? []).some((d) => a === baseDomain(d, more));
}
