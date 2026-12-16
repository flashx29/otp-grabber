import { FIELD_SHAPE, type FieldScoreKey, type FieldShapeKey, type RemoteConfig } from './remoteConfig';
import { pin } from './guard';
// Detects one-time-code fields and fills them. Shared by the on-demand fill
// script and the inline dropdown script.

// ---------- detection ----------

// Built-in rules; the remote config ("field" section) can replace each list.
const BUILT_IN = {
  /** Unambiguous OTP wording. Applied to normalized text ("otpCode" -> "otp code"). */
  strong: [
    'otp', 'one ?time', '2fa', 'mfa', 'totp', 'passcode',
    '(verification|verify|security|auth|authentication|confirmation|sms|login|sign ?in|access|email|mfa|2 ?step|two ?factor) ?(code|pin|token)',
    'cod ?(de )?(verificare|confirmare|autentificare)',
  ],
  /** Ambiguous wording that needs more evidence (length, numeric keyboard...). */
  weak: ['code', 'cod', 'pin', 'token', 'verify', 'verification', 'challenge'],
  /** Things that are "codes" but not OTPs. */
  negative: [
    'promo', 'coupon', 'discount', 'gift', 'voucher', 'referral', 'invite', 'zip', 'postal', 'post ?code',
    'country', 'area', 'dial', 'phone', 'mobile', 'card', 'cvv', 'cvc', 'csc', 'captcha', 'search',
    'user ?name', 'email address', 'e ?mail', 'address', 'qr', 'tracking', 'product', 'sku', 'color',
    'colour', 'language', 'currency',
  ],
  /** Page text that says the page asks for a code. */
  pageContext: [
    'verification', 'verify', '2-step', 'two-step', 'two-factor', '2fa', 'one-time', 'enter the code',
    'we sent', 'security code', 'cod de',
  ],
};
export const OTP_THRESHOLD = 50;
// Points per piece of evidence; the remote config ("field.scores") can change single ones.
export const FIELD_POINTS: Record<FieldScoreKey, number> = {
  strong: 60, // unambiguous OTP wording
  weak: 25, // ambiguous wording
  negative: -60, // promo / zip / card ... wording (unless strong wording is there too)
  maxLength: 15, // maxlength in the code-like range
  pattern: 15, // pattern="\d{6}"
  numeric: 10, // numeric keyboard, type=tel/number
  pageContext: 15, // the page talks about codes
};
const SHAPE = Object.fromEntries(Object.entries(FIELD_SHAPE).map(([k, [builtIn]]) => [k, builtIn])) as Record<FieldShapeKey, number>;
let points = FIELD_POINTS;
let shape = SHAPE;

const words = (list: string[]) => new RegExp(`\\b(?:${list.join('|')})\\b`, 'i');
let STRONG = words(BUILT_IN.strong);
let WEAK = words(BUILT_IN.weak);
let NEGATIVE = words(BUILT_IN.negative);
let PAGE_CONTEXT = new RegExp(`(?:${BUILT_IN.pageContext.join('|')})`, 'i');
let threshold = OTP_THRESHOLD;

/** Applies the remote "field" rules; anything left empty keeps the built-in list. */
export function setFieldRules(cfg?: RemoteConfig['field']) {
  const pick = (k: keyof typeof BUILT_IN) => (cfg?.[k].length ? cfg[k] : BUILT_IN[k]);
  const safe = (k: keyof typeof BUILT_IN, make: (l: string[]) => RegExp) => {
    try {
      return make(pick(k));
    } catch {
      return make(BUILT_IN[k]); // never leave detection broken
    }
  };
  STRONG = safe('strong', words);
  WEAK = safe('weak', words);
  NEGATIVE = safe('negative', words);
  PAGE_CONTEXT = safe('pageContext', (l) => new RegExp(`(?:${l.join('|')})`, 'i'));
  threshold = cfg?.threshold ?? OTP_THRESHOLD;
  points = { ...FIELD_POINTS, ...cfg?.scores };
  shape = { ...SHAPE, ...cfg?.shape };
}

const ALLOWED_TYPES = ['text', 'tel', 'number', 'password', ''];

function normalize(s: string) {
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2') // otpCode -> otp Code
    .replace(/[_\-.:[\]#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// ---------- shadow DOM (web components) ----------

/** An element's shadow root, open or closed (content scripts may look inside closed ones). */
function shadowOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  if (!el.localName.includes('-')) return null; // only custom elements can have a closed root we care about
  try {
    const anyEl = el as unknown as { openOrClosedShadowRoot?: ShadowRoot | null }; // Firefox
    const dom = (globalThis as unknown as { chrome?: { dom?: { openOrClosedShadowRoot?: (e: Element) => ShadowRoot | null } } })
      .chrome?.dom; // Chrome
    return anyEl.openOrClosedShadowRoot ?? dom?.openOrClosedShadowRoot?.(el) ?? null;
  } catch {
    return null;
  }
}

/** The focused element, looking through shadow roots (document.activeElement stops at the host). */
export function deepActive(): Element | null {
  let a = document.activeElement;
  for (let depth = 0; a && depth < 10; depth++) {
    const inner = shadowOf(a)?.activeElement;
    if (!inner) break;
    a = inner;
  }
  return a;
}

/** Every <input> on the page, including those inside shadow roots. */
function allInputs(root: ParentNode = document, out: HTMLInputElement[] = [], depth = 0): HTMLInputElement[] {
  out.push(...root.querySelectorAll('input'));
  if (depth < 4)
    for (const el of root.querySelectorAll('*')) {
      const inner = shadowOf(el);
      if (inner) allInputs(inner, out, depth + 1);
    }
  return out;
}

function textOfIds(el: Element, ids: string | null) {
  if (!ids) return '';
  // ids resolve inside the field's own tree (its shadow root, if it has one)
  const root = el.getRootNode() as Document | ShadowRoot;
  const byId = (id: string) => (typeof root.getElementById === 'function' ? root : document).getElementById(id);
  return ids
    .split(/\s+/)
    .map((id) => (id ? byId(id)?.textContent ?? '' : ''))
    .join(' ');
}

/** All human/dev text describing a field: attributes, linked labels, aria references. */
export function describeField(el: HTMLInputElement) {
  const parts = [
    el.id,
    el.name,
    el.placeholder,
    el.title,
    el.getAttribute('aria-label'),
    el.getAttribute('aria-labelledby'), // ids are often descriptive too, e.g. "otpCode-_r0_-label"
    textOfIds(el, el.getAttribute('aria-labelledby')),
    textOfIds(el, el.getAttribute('aria-describedby')),
    el.getAttribute('data-testid'),
    el.getAttribute('data-test'),
    ...[...(el.labels ?? [])].map((l) => l.textContent),
  ];
  return normalize(parts.filter(Boolean).join(' '));
}

export function visible(el: HTMLElement) {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
}

export function usable(el: HTMLInputElement) {
  return !el.disabled && !el.readOnly && ALLOWED_TYPES.includes(el.type) && visible(el);
}

/**
 * 0..100 confidence that an input is a one-time-code field.
 * Example: <input id="otp-code-input" name="otpCode" type="tel" maxlength="8" pattern="\d{8}">
 *   strong "otp" 60 + maxlength 15 + pattern 15 + tel 10 = 100
 */
export function otpScore(el: HTMLInputElement): number {
  if (!usable(el)) return 0;
  if (el.autocomplete?.toLowerCase() === 'one-time-code') return 100;

  const text = describeField(el).slice(0, 500); // bounded input for remote patterns
  let s = 0;
  const strong = STRONG.test(text);
  if (strong) s += points.strong;
  else if (WEAK.test(text)) s += points.weak;
  if (NEGATIVE.test(text) && !strong) s += points.negative;
  if (el.type === 'password' && !strong) return 0; // regular password field

  const max = el.maxLength;
  if (max >= shape.lengthMin && max <= shape.lengthMax) s += points.maxLength;
  const pattern = el.getAttribute('pattern') ?? '';
  if (/(\\d|\[0-9\])\{[4-8](,[4-8]?)?\}/.test(pattern)) s += points.pattern;
  const mode = el.inputMode || el.getAttribute('inputmode') || '';
  if (mode === 'numeric' || el.type === 'tel' || el.type === 'number') s += points.numeric;

  // Some evidence already: does the page talk about codes?
  if (s >= Math.min(points.weak, threshold) && s < threshold) {
    const ctx = `${document.title} ${[...document.querySelectorAll('h1,h2,h3,legend,label,p')]
      .slice(0, 40)
      .map((n) => n.textContent)
      .join(' ')}`.slice(0, 5000);
    if (PAGE_CONTEXT.test(ctx)) s += points.pageContext;
  }
  return Math.max(0, Math.min(100, s));
}

/** A group of 4–8 (shape.splitMin–splitMax) single-character inputs (split OTP boxes) sharing an ancestor. */
export function splitGroup(el: HTMLInputElement): HTMLInputElement[] | undefined {
  if (el.maxLength !== 1 || !usable(el)) return;
  let parent: HTMLElement | null = el.parentElement;
  for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
    const boxes = [...parent.querySelectorAll('input')].filter((i) => i.maxLength === 1 && usable(i));
    if (boxes.length >= shape.splitMin && boxes.length <= shape.splitMax) return boxes;
  }
}

export type Target = { type: 'single'; input: HTMLInputElement } | { type: 'multi'; inputs: HTMLInputElement[] };

// Per-site code-field selectors from the remote rules, for sites the heuristics miss.
let siteSelectors: string[] = [];
export function setSiteSelectors(list: string[]) {
  siteSelectors = list;
}
function matchesSiteRule(el: Element) {
  return siteSelectors.some((s) => {
    try {
      return el.matches(s);
    } catch {
      return false; // invalid selector: ignore it
    }
  });
}
function siteRuleInputs(): HTMLInputElement[] {
  for (const s of siteSelectors) {
    try {
      const found = [...document.querySelectorAll(s)].filter(
        (e): e is HTMLInputElement => e instanceof HTMLInputElement && usable(e),
      );
      if (found.length) return found;
    } catch {
      /* invalid selector */
    }
  }
  return [];
}

/** If this input is an OTP field (single or one box of a split group), return it as a target. */
export function otpTargetFor(el: HTMLInputElement): Target | undefined {
  if (matchesSiteRule(el)) {
    const g = splitGroup(el);
    return g ? { type: 'multi', inputs: g } : { type: 'single', input: el };
  }
  const group = splitGroup(el);
  if (group) return { type: 'multi', inputs: group };
  if (otpScore(el) >= threshold) return { type: 'single', input: el };
}

/** The field the user pointed at (right-click menu), with the rest of its split boxes if it has any. */
export function targetAt(el: HTMLInputElement): Target {
  const group = splitGroup(el);
  return group ? { type: 'multi', inputs: group } : { type: 'single', input: el };
}

/**
 * Best target on the page for the shortcut and the popup, where the user did not point at a
 * field: the focused field if it is a code field, else the most OTP-looking field. Only when the
 * page has no recognisable code field at all does the focused field get the code, so a code never
 * lands in a search or name box that merely had the cursor while a real code field is there.
 * (The right-click menu uses targetAt: there the user chose the field.)
 */
export function findTarget(focused: HTMLInputElement | null): Target | undefined {
  const here = focused && usable(focused) ? focused : null;
  return (here && otpTargetFor(here)) || bestOnPage() || (here ? { type: 'single', input: here } : undefined);
}

function bestOnPage(): Target | undefined {
  const ruled = siteRuleInputs();
  if (ruled.length) {
    const g = splitGroup(ruled[0]!);
    if (g) return { type: 'multi', inputs: g };
    return ruled.length >= shape.splitMin && ruled.length <= shape.splitMax && ruled.every((i) => i.maxLength === 1)
      ? { type: 'multi', inputs: ruled }
      : { type: 'single', input: ruled[0]! };
  }
  const inputs = allInputs().filter(usable);
  for (const i of inputs) {
    const group = splitGroup(i);
    if (group) return { type: 'multi', inputs: group };
  }
  let best: { el: HTMLInputElement; s: number } | undefined;
  for (const el of inputs) {
    const s = otpScore(el);
    if (!best || s > best.s) best = { el, s };
  }
  if (best && best.s >= threshold) return { type: 'single', input: best.el };
}

// ---------- filling (works with React/Vue/Angular controlled inputs) ----------

function setNative(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter ? setter.call(el, value) : (el.value = value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function fillOne(el: HTMLInputElement, code: string) {
  el.focus();
  setNative(el, code);
  return el.value.replace(/\s|-/g, '') === code;
}

function fillMany(inputs: HTMLInputElement[], code: string) {
  const chars = code.split('');
  if (chars.length !== inputs.length) return inputs[0] ? fillOne(inputs[0], code) : false;
  inputs.forEach((el, i) => {
    const ch = chars[i] ?? '';
    el.focus();
    setNative(el, ch);
    el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
  });
  return inputs.map((i) => i.value).join('') === code;
}

export function fillTarget(t: Target, code: string) {
  return t.type === 'single' ? fillOne(t.input, code) : fillMany(t.inputs, code);
}

// ---------- toast ----------

let current: HTMLDivElement | null = null;
let timer: number | undefined;

/**
 * Shows our element above everything, including a site's modal <dialog>, popover or fullscreen
 * element: those sit in the browser's "top layer", above any z-index, and make the rest of
 * the page unclickable. So: put the element inside the open modal (stays clickable) and
 * promote it to the top layer itself (stays on top).
 */
export function attachOnTop(el: HTMLElement, near?: Element | null) {
  const modal =
    (near?.closest('dialog') as HTMLDialogElement | null) ??
    document.querySelector<HTMLDialogElement>('dialog[open]');
  const parent = modal?.matches(':modal') ? modal : document.fullscreenElement ?? document.documentElement;
  if (typeof el.showPopover === 'function') el.setAttribute('popover', 'manual');
  parent.append(el);
  try {
    el.showPopover?.();
  } catch {
    /* older browser: the z-index still covers ordinary pages */
  }
}

// The OTP Grabber logo (public/logo-small.svg), built with DOM calls: an <img> would be blocked
// by sites whose Content-Security-Policy doesn't allow extension or data: images.
const SVG_NS = 'http://www.w3.org/2000/svg';
const LOGO_PARTS: [string, Record<string, string>][] = [
  ['path', { d: 'M36 54 V38 a28 28 0 0 1 56 0 V54', fill: 'none', stroke: '#f26522', 'stroke-width': '14', 'stroke-linecap': 'round' }],
  ['rect', { x: '8', y: '52', width: '112', height: '70', rx: '18', fill: '#f26522', stroke: '#fff', 'stroke-width': '3' }],
  ['path', { fill: '#fff', d: 'M22.46 86.42Q22.46 79.76 26.17 76.05Q29.88 72.33 36.50 72.33Q43.29 72.33 46.97 75.98Q50.64 79.63 50.64 86.20Q50.64 90.96 49.04 94.02Q47.43 97.07 44.40 98.77Q41.36 100.46 36.84 100.46Q32.23 100.46 29.22 99Q26.20 97.53 24.33 94.36Q22.46 91.19 22.46 86.42M30.86 86.46Q30.86 90.57 32.39 92.37Q33.92 94.17 36.56 94.17Q39.27 94.17 40.75 92.41Q42.24 90.65 42.24 86.08Q42.24 82.24 40.69 80.47Q39.14 78.70 36.48 78.70Q33.94 78.70 32.40 80.50Q30.86 82.30 30.86 86.46M53.26 79.52L53.26 72.80L78.81 72.80L78.81 79.52L70.23 79.52L70.23 100L61.83 100L61.83 79.52L53.26 79.52M82.57 100L82.57 72.80L96.54 72.80Q101.11 72.80 103.38 74.97Q105.66 77.14 105.66 81.15Q105.66 85.27 103.18 87.59Q100.70 89.91 95.62 89.91L91.02 89.91L91.02 100L82.57 100M91.02 78.33L91.02 84.40L93.08 84.40Q95.51 84.40 96.49 83.55Q97.47 82.71 97.47 81.39Q97.47 80.11 96.62 79.22Q95.77 78.33 93.41 78.33' }],
];

function logo(size: number) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 128 128');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of LOGO_PARTS) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}

const TOAST_CSS = `
  .box { display: flex; gap: 10px; align-items: center; max-width: min(380px, calc(100vw - 32px));
    box-sizing: border-box; padding: 10px 14px; border-radius: 10px; background: rgba(17,24,39,.94); color: #fff;
    font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.3); text-align: left; }
  svg { flex: none; display: block; }
  .body { min-width: 0; overflow-wrap: anywhere; }
  .row { margin-top: 8px; display: flex; gap: 8px; justify-content: flex-end; }
  button { all: unset; cursor: pointer; padding: 4px 10px; border-radius: 6px; font-weight: 600;
    background: #ffffff22; color: #fff; }
  button.primary { background: #f26522; }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
`;

/**
 * A notice on the page with the OTP Grabber logo. Lives in a closed shadow root, so page CSS
 * can't restyle it and page scripts can't read it. Returns the outer element (to remove it)
 * and the body (to add buttons).
 */
export function toast(text: string, ms: number): { el: HTMLDivElement; body: HTMLDivElement } {
  current?.remove();
  clearTimeout(timer);
  const el = document.createElement('div');
  pin(el, {
    all: 'initial',
    position: 'fixed',
    'z-index': '2147483647',
    display: 'block',
    padding: '0',
    border: '0',
    background: 'transparent',
    // Top centre: chat bubbles and cookie bars usually sit in the bottom corners.
    inset: '16px 0 auto 0',
    width: 'fit-content',
    margin: '0 auto',
    overflow: 'visible',
    opacity: '1',
    visibility: 'visible',
    'pointer-events': 'auto',
  });
  const shadow = el.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = TOAST_CSS;
  const box = document.createElement('div');
  box.className = 'box';
  box.setAttribute('role', 'status');
  const body = document.createElement('div');
  body.className = 'body';
  body.textContent = text;
  box.append(logo(18), body);
  shadow.append(style, box);
  attachOnTop(el, deepActive());
  current = el;
  if (ms) timer = window.setTimeout(() => el.remove(), ms);
  return { el, body };
}

export function hideToast() {
  current?.remove();
  current = null;
  clearTimeout(timer);
}

/** Adds buttons under a toast's text. */
export function toastButtons(body: HTMLElement, buttons: { label: string; primary?: boolean; onClick: () => void }[]) {
  const row = document.createElement('div');
  row.className = 'row';
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.textContent = b.label;
    if (b.primary) btn.className = 'primary';
    btn.onclick = b.onClick;
    row.append(btn);
  }
  body.append(row);
}
