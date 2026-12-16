// Rules the team can change without a new release (sites where the dropdown is off,
// sender aliases, per-site code-field selectors, switches, update notice).
// Checked once an hour. Data only: nothing downloaded is ever run as code, and the
// request carries only the extension version — never codes, emails or accounts.

/** Set in .env. Empty: nothing is downloaded and the built-in rules are used. */
export const CONFIG_URL: string | undefined = import.meta.env.WXT_CONFIG_URL || undefined;
export const CONFIG_KEY = 'remoteConfig';

// Numbers the config can change: [built-in value, lowest allowed, highest allowed].
// The limits keep a wrong value from breaking filling or hammering Gmail / Microsoft.
export const NUMBERS = {
  timing: {
    codeMaxAgeMinutes: [10, 2, 30], // how long a code stays listed
    lookbackMinutes: [3, 0, 10], // shortcut / right-click: codes this old still count as "the new one"
    badgeMinutes: [5, 1, 30], // how long a code counts on the toolbar badge
    searchSeconds: [60, 10, 180], // shortcut / right-click: how long to wait for the email
    searchEverySeconds: [5, 3, 30], // ...checking this often
    popupEverySeconds: [5, 3, 60], // open popup re-checks mail
    dropdownEverySeconds: [3, 2, 60], // open dropdown re-checks mail
    dropdownGiveUpSeconds: [60, 10, 600], // dropdown closes after waiting this long with no code
    mailCheckMinutes: [1, 1, 60], // background check for the badge
    reuseSeconds: [2, 1, 30], // a mailbox read this fresh is reused instead of reading again
    clipboardClearMinutes: [1, 1, 10], // after Copy
    configCheckMinutes: [60, 15, 1440], // how often this file is downloaded
  },
  mail: {
    outlookMessages: [15, 5, 50], // newest messages read per Outlook account
    outlookBodyChars: [4000, 500, 10000], // of a message whose preview was cut off
    gmailAccounts: [6, 1, 10], // signed-in Gmail accounts checked
  },
  ui: {
    popupCodes: [3, 1, 10], // codes shown before "Show all"
    dropdownCodes: [3, 1, 5],
    dropdownMinWidth: [280, 200, 400], // px
    dropdownMaxWidth: [360, 280, 600],
    dropdownWaitingWidth: [220, 160, 360], // the small "Waiting for a code…" pill
  },
} as const;
type Section = keyof typeof NUMBERS;
export type Numbers = { [S in Section]: Record<keyof (typeof NUMBERS)[S], number> };
type NumberOverrides = { [S in Section]: Partial<Record<keyof (typeof NUMBERS)[S], number>> };

// Points for recognising a code field (utils/otpField.ts).
export const FIELD_SCORE_KEYS = ['strong', 'weak', 'negative', 'maxLength', 'pattern', 'numeric', 'pageContext'] as const;
export type FieldScoreKey = (typeof FIELD_SCORE_KEYS)[number];
// Shape of a code field: [built-in, lowest, highest].
export const FIELD_SHAPE = {
  splitMin: [4, 2, 12], // a row of this many one-character boxes is a split code field
  splitMax: [8, 2, 12],
  lengthMin: [4, 1, 20], // a maxlength in this range looks like a code
  lengthMax: [10, 1, 20],
} as const;
export type FieldShapeKey = keyof typeof FIELD_SHAPE;

export const SCORE_KEYS = [
  'keyword', // each keyword near the code
  'keywordBefore', // characters before the code searched for keywords
  'keywordAfter', // characters after the code searched for keywords
  'leadIn', // code right after "code is", "cod:", ...
  'sixDigits', // exactly 6 digits
  'year', // looks like a year (1900-2099)
  'numberContext', // part of a price, time, date or percentage
  'phoneContext', // after "tel", "phone", "+"
] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];

export interface RemoteConfig {
  features: { suggest: boolean; outlook: boolean };
  minVersion: string | null;
  updateMessage: string | null;
  disabledSites: string[];
  /** site domain -> domains its code emails come from */
  senderAliases: Record<string, string[]>;
  siteRules: { host: string; otpSelector: string }[];
  /**
   * More second-level labels that work like "co" in "bank.co.uk" (the site name is one label
   * further left). Added to the built-in ones (co, com, org, net, gov, ac, edu); can't remove any.
   */
  countrySuffixes: string[];
  /** Overrides for the numbers in NUMBERS; missing ones keep the built-in value. */
  timing: NumberOverrides['timing'];
  mail: NumberOverrides['mail'];
  ui: NumberOverrides['ui'];
  /**
   * More domains where anyone can publish under their own subdomain (like github.io), so a page
   * there never matches the emails of the company that owns the domain. Added to the built-in
   * list in utils/extract.ts; nothing here can remove a built-in entry.
   */
  sharedHosts: string[];
  /** Finding the code in an email. Empty list / null = the built-in rules. */
  email: {
    keywords: string[];
    wholeWords: string[];
    codePatterns: string[];
    /** "code", "otp", ...: a number right after one of these ("code is 123456") gets the leadIn points. */
    leadInWords: string[];
    /** "is", "este": words allowed between a lead-in word and the code. */
    leadInLinks: string[];
    /** "tel", "phone": a number right after one of these gets the phoneContext penalty. */
    phoneWords: string[];
    /** "order", "invoice": a number right after one of these gets the numberContext penalty. */
    orderWords: string[];
    minScore: number | null;
    /** Overrides for single score points; missing ones keep the built-in value. */
    scores: Partial<Record<ScoreKey, number>>;
  };
  /** Recognising code fields. Empty list / null = the built-in rules. */
  field: {
    strong: string[];
    weak: string[];
    negative: string[];
    pageContext: string[];
    threshold: number | null;
    /** Overrides for single points; missing ones keep the built-in value. */
    scores: Partial<Record<FieldScoreKey, number>>;
    /** Overrides for FIELD_SHAPE; missing ones keep the built-in value. */
    shape: Partial<Record<FieldShapeKey, number>>;
  };
}

export const DEFAULT_CONFIG: RemoteConfig = {
  features: { suggest: true, outlook: true },
  minVersion: null,
  updateMessage: null,
  disabledSites: [],
  senderAliases: {},
  siteRules: [],
  sharedHosts: [],
  countrySuffixes: [],
  timing: {},
  mail: {},
  ui: {},
  email: {
    keywords: [], wholeWords: [], codePatterns: [], leadInWords: [], leadInLinks: [], phoneWords: [], orderWords: [],
    minScore: null, scores: {},
  },
  field: { strong: [], weak: [], negative: [], pageContext: [], threshold: null, scores: {}, shape: {} },
};

/** Every number with its config override or built-in value. */
export function numbers(cfg: Pick<RemoteConfig, Section> = DEFAULT_CONFIG): Numbers {
  const out: Record<string, Record<string, number>> = {};
  for (const [section, keys] of Object.entries(NUMBERS)) {
    out[section] = {};
    const over = (cfg[section as Section] ?? {}) as Record<string, number | undefined>;
    for (const [k, [builtIn]] of Object.entries(keys)) out[section]![k] = over[k] ?? builtIn;
  }
  return out as Numbers;
}

const HOST = /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
const VERSION = /^\d+(\.\d+){0,3}$/;
const MAX_ITEMS = 1000;
// A site's code emails come from a handful of domains. A long list would only serve to make
// every sender "match" a site, which switches off the different-site warning.
const MAX_ALIAS_SENDERS = 10;
// How many ways the optional parts of a pattern can combine ("a?b?" = 4, "\d{0,20}" = 21).
const MAX_AMBIGUITY = 256;

const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : undefined);
const host = (v: unknown) => {
  const s = str(v, 253)?.toLowerCase();
  return s && HOST.test(s) ? s : undefined;
};

const KEYWORD = /^[\p{L}\p{N}][\p{L}\p{N} -]{0,39}$/u;
const MAX_PATTERNS = 200;

/**
 * A regex from the config, or undefined if it's unusable. Kept to a shape that can't
 * backtrack badly (it runs on every page and on every email):
 * - no quantified groups like (a+)+ or (a|a)*  ("?" after a group is fine);
 * - one * + or {n,}; up to `maxUnbounded` when all of them sit in separate lookaheads, so no \d*\d*x chains;
 * - repeat counts {n,m} up to 20;
 * - the optional parts ("?" and {n,m}) can combine in at most MAX_AMBIGUITY ways, so no
 *   a?a?a?a?... or \w{0,20}\w{0,20}\w{0,20} chains;
 * - no backreferences or named groups (they change meaning once pieces are joined);
 * - must compile on its own.
 */
export function safePattern(v: unknown, opts: { needsGroup?: boolean; maxUnbounded?: number } = {}): string | undefined {
  const src = str(v, 300);
  if (!src) return;
  if (/\\[1-9]|\\k<|\(\?<(?![=!])/.test(src)) return;
  // Skeleton: every escape and every [class] becomes one plain atom, so ")" or "+" inside them don't count.
  const skel = src.replace(/\\./g, 'E').replace(/\[[^\]]*\]/g, 'C');
  if (/\)[*+{]/.test(skel)) return;
  const unbounded = (s: string) => (s.match(/[*+]|\{\d+,\}/g) ?? []).length;
  const ahead = skel.match(/\(\?[=!][^()]*\)/g) ?? [];
  const apart = ahead.every((g) => unbounded(g) <= 1) && ahead.reduce((n, g) => n + unbounded(g), 0) === unbounded(skel);
  if (unbounded(skel) > (apart ? (opts.maxUnbounded ?? 1) : 1)) return;
  for (const m of skel.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) if (Number(m[1]) > 20 || Number(m[2] || 0) > 20) return;
  // "?" counts unless it opens a group "(?" or makes a quantifier lazy ("+?", "}?").
  let ways = 1;
  for (const m of skel.matchAll(/(?<![(*+?}])\?|\{(\d+),(\d+)\}/g))
    ways *= m[1] === undefined ? 2 : Math.max(1, Number(m[2]) - Number(m[1]) + 1);
  if (ways > MAX_AMBIGUITY) return;
  try {
    new RegExp(src);
    const m = new RegExp(`(?:${src})|`).exec('');
    if (opts.needsGroup && (!m || m.length < 2 || new RegExp(src).test(''))) return; // needs (code) and must not match nothing
  } catch {
    return;
  }
  return src;
}

/** Field pieces are joined into one regex; if the joined form fails, use the built-in list. */
function joinable(list: string[]) {
  try {
    if (list.length) new RegExp(`\\b(?:${list.join('|')})\\b`, 'i');
    return list;
  } catch {
    return [];
  }
}

const int = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;

/** Strict parse of the server's JSON. Anything malformed is dropped, never trusted. */
export function parseConfig(raw: unknown): RemoteConfig | undefined {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as Record<string, unknown>;
  if (r.schema !== 1) return;
  const f = (r.features ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : []);

  const aliases: Record<string, string[]> = {};
  if (r.senderAliases && typeof r.senderAliases === 'object')
    for (const [site, senders] of Object.entries(r.senderAliases as Record<string, unknown>).slice(0, MAX_ITEMS)) {
      const s = host(site);
      const ok = list(senders).map(host).filter((x): x is string => !!x);
      if (s && ok.length && ok.length <= MAX_ALIAS_SENDERS) aliases[s] = ok;
    }

  const e = (r.email && typeof r.email === 'object' ? r.email : {}) as Record<string, unknown>;
  const fd = (r.field && typeof r.field === 'object' ? r.field : {}) as Record<string, unknown>;
  const words = (v: unknown) =>
    list(v)
      .slice(0, MAX_PATTERNS)
      .map((w) => (typeof w === 'string' && KEYWORD.test(w.trim()) ? w.trim().toLowerCase() : undefined))
      .filter((x): x is string => !!x);
  const patterns = (v: unknown, opts: { needsGroup?: boolean; maxUnbounded?: number } = {}) =>
    list(v)
      .slice(0, MAX_PATTERNS)
      .map((p) => safePattern(p, opts))
      .filter((x): x is string => !!x);

  const scores = (v: unknown) => {
    const out: Partial<Record<ScoreKey, number>> = {};
    if (v && typeof v === 'object')
      for (const k of SCORE_KEYS) {
        const n = (v as Record<string, unknown>)[k];
        // window sizes are character counts; the rest are points
        const ok = k === 'keywordBefore' || k === 'keywordAfter' ? int(n, 0, 300) : int(n, -100, 100);
        if (ok !== null) out[k] = ok;
      }
    return out;
  };

  /** Whole numbers within [low, high] from a table of [built-in, low, high]; anything else is dropped. */
  const ranged = (v: unknown, table: Record<string, readonly [number, number, number]>) => {
    const out: Record<string, number> = {};
    if (v && typeof v === 'object')
      for (const [k, [, low, high]] of Object.entries(table)) {
        const ok = int((v as Record<string, unknown>)[k], low, high);
        if (ok !== null) out[k] = ok;
      }
    return out;
  };
  const fieldScores = (v: unknown) => {
    const out: Partial<Record<FieldScoreKey, number>> = {};
    if (v && typeof v === 'object')
      for (const k of FIELD_SCORE_KEYS) {
        const ok = int((v as Record<string, unknown>)[k], -100, 100);
        if (ok !== null) out[k] = ok;
      }
    return out;
  };
  // A pair where min > max would switch detection off: drop both.
  const shape = ranged(fd.shape, FIELD_SHAPE) as Partial<Record<FieldShapeKey, number>>;
  const at = (k: FieldShapeKey) => shape[k] ?? FIELD_SHAPE[k][0];
  if (at('splitMin') > at('splitMax')) delete shape.splitMin, delete shape.splitMax;
  if (at('lengthMin') > at('lengthMax')) delete shape.lengthMin, delete shape.lengthMax;
  const ui = ranged(r.ui, NUMBERS.ui) as NumberOverrides['ui'];
  if ((ui.dropdownMinWidth ?? NUMBERS.ui.dropdownMinWidth[0]) > (ui.dropdownMaxWidth ?? NUMBERS.ui.dropdownMaxWidth[0]))
    delete ui.dropdownMinWidth, delete ui.dropdownMaxWidth;

  const minVersion = str(r.minVersion, 20);
  return {
    features: { suggest: f.suggest !== false, outlook: f.outlook !== false },
    minVersion: minVersion && VERSION.test(minVersion) ? minVersion : null,
    updateMessage: str(r.updateMessage, 200) ?? null,
    disabledSites: list(r.disabledSites).map(host).filter((x): x is string => !!x),
    senderAliases: aliases,
    siteRules: list(r.siteRules)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const h = host(o.host);
        const sel = str(o.otpSelector, 300);
        return h && sel ? { host: h, otpSelector: sel } : undefined;
      })
      .filter((x): x is { host: string; otpSelector: string } => !!x),
    sharedHosts: list(r.sharedHosts).map(host).filter((x): x is string => !!x),
    countrySuffixes: list(r.countrySuffixes)
      .slice(0, MAX_PATTERNS)
      .map((s) => (typeof s === 'string' && /^[a-z]{2,10}$/.test(s.toLowerCase()) ? s.toLowerCase() : undefined))
      .filter((x): x is string => !!x),
    timing: ranged(r.timing, NUMBERS.timing) as NumberOverrides['timing'],
    mail: ranged(r.mail, NUMBERS.mail) as NumberOverrides['mail'],
    ui,
    email: {
      keywords: words(e.keywords),
      wholeWords: words(e.wholeWords),
      codePatterns: patterns(e.codePatterns, { needsGroup: true, maxUnbounded: 2 }),
      leadInWords: words(e.leadInWords),
      leadInLinks: words(e.leadInLinks),
      phoneWords: words(e.phoneWords),
      orderWords: words(e.orderWords),
      minScore: int(e.minScore, 0, 100),
      scores: scores(e.scores),
    },
    field: {
      strong: joinable(patterns(fd.strong)),
      weak: joinable(patterns(fd.weak)),
      negative: joinable(patterns(fd.negative)),
      pageContext: joinable(patterns(fd.pageContext)),
      threshold: int(fd.threshold, 1, 100),
      scores: fieldScores(fd.scores),
      shape,
    },
  };
}

/**
 * Last good copy, or the built-in defaults. For the background and extension pages;
 * content scripts can't read the storage and use getPageInfo() (utils/pageInfo.ts).
 */
export async function getRemoteConfig(): Promise<RemoteConfig> {
  try {
    const { [CONFIG_KEY]: stored } = await browser.storage.local.get(CONFIG_KEY);
    const parsed = stored && typeof stored === 'object' ? parseConfig({ schema: 1, ...stored }) : undefined;
    return parsed ?? DEFAULT_CONFIG;
  } catch {
    return DEFAULT_CONFIG;
  }
}

/** Background only. Keeps the last good copy if the server is down or answers garbage. */
export async function refreshRemoteConfig(): Promise<boolean> {
  if (!CONFIG_URL) return false;
  try {
    const v = encodeURIComponent(browser.runtime.getManifest().version);
    const res = await fetch(`${CONFIG_URL}?v=${v}`, {
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const parsed = parseConfig(await res.json());
    if (!parsed) return false;
    // Unchanged: don't write, so open tabs and the background don't re-apply it every hour.
    const { [CONFIG_KEY]: stored } = await browser.storage.local.get(CONFIG_KEY);
    if (JSON.stringify(stored) === JSON.stringify(parsed)) return true;
    await browser.storage.local.set({ [CONFIG_KEY]: parsed });
    return true;
  } catch {
    return false;
  }
}

/** "login.example.com" is covered by an "example.com" entry. */
export function hostInList(h: string, list: string[]) {
  const x = h.toLowerCase();
  return list.some((e) => x === e || x.endsWith(`.${e}`));
}

/** True when version a is older than b ("0.1.9" < "0.2.0"). */
export function versionLess(a: string, b: string) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

/** Selectors from the rules for this page's host. */
export const selectorsFor = (h: string, cfg: RemoteConfig) =>
  cfg.siteRules.filter((r) => hostInList(h, [r.host])).map((r) => r.otpSelector);
