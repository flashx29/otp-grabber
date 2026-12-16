// Bitwarden-style inline menu: when the user focuses a field that looks like an
// OTP field, show a small dropdown under it with recent codes from Gmail.
//
// Registered dynamically on all sites only after the user turns on
// "Suggest codes in fields" (and grants all-sites access) in the popup.
//
// The dropdown is an iframe of an extension page, so the page itself can never
// read the codes listed in it. A code only enters the page when the user picks it.
import type { FillResult, PageMessage } from '@/utils/messages';
import { attachOnTop, deepActive, fillTarget, otpTargetFor, setFieldRules, setSiteSelectors, toast, type Target } from '@/utils/otpField';
import { getPageInfo } from '@/utils/pageInfo';
import { hostInList, numbers, selectorsFor } from '@/utils/remoteConfig';

const SUGGEST_URL = browser.runtime.getURL('/suggest.html');
const SUGGEST_ORIGIN = new URL(SUGGEST_URL).origin;

export default defineContentScript({
  registration: 'runtime',
  async main() {
    const w = window as unknown as { __otpGrabberInline?: boolean };
    if (w.__otpGrabberInline || location.hostname === 'mail.google.com') return;
    w.__otpGrabberInline = true;

    // Off here when the user chose "Never on this site", or the site is on the remote off-list
    // (e.g. a site where the dropdown breaks the page).
    const here = location.hostname.toLowerCase();
    let blocked = false;
    // Dropdown widths in px (config: ui.dropdown*Width).
    let WIDTH = { min: 280, max: 360, compact: 220 };
    const applyInfo = async () => {
      const { config, blocked: sites } = await getPageInfo();
      const { ui } = numbers(config);
      WIDTH = { min: ui.dropdownMinWidth, max: ui.dropdownMaxWidth, compact: ui.dropdownWaitingWidth };
      blocked = sites.includes(here) || !config.features.suggest || hostInList(here, config.disabledSites);
      setSiteSelectors(selectorsFor(here, config));
      setFieldRules(config.field);
      if (blocked) close();
    };

    let anchor: HTMLInputElement | null = null;
    let target: Target | undefined;
    let host: HTMLDivElement | null = null;
    let frame: HTMLIFrameElement | null = null;
    let nonce: string | undefined; // set while the background knows about our dropdown
    let opening = 0; // bumps on every open/close, so a slow open() notices it was overtaken
    let height = 64;
    let compact = false;
    const dismissed = new WeakSet<HTMLInputElement>();

    await applyInfo();

    /** Inline styles with !important: the page's stylesheets can't restyle (hide, shrink, fade) our element. */
    function style(el: HTMLElement, props: Record<string, string>) {
      for (const [k, v] of Object.entries(props)) el.style.setProperty(k, v, 'important');
    }

    function width(r: { width: number }) {
      return compact ? WIDTH.compact : Math.max(WIDTH.min, Math.min(WIDTH.max, r.width));
    }

    function position() {
      if (!anchor || !host) return;
      const r = (target?.type === 'multi' ? groupRect(target.inputs) : anchor.getBoundingClientRect());
      if (r.bottom < 0 || r.top > innerHeight) return close();
      const wd = Math.min(width(r), innerWidth - 16);
      const left = Math.min(Math.max(8, r.left), innerWidth - wd - 8);
      const below = r.bottom + 4 + height <= innerHeight;
      style(host, {
        left: `${left}px`,
        top: `${below ? r.bottom + 4 : Math.max(8, r.top - height - 4)}px`,
        width: `${wd}px`,
        height: `${height}px`,
      });
    }

    /**
     * Is our menu really in front of the user? A page could fade it, shrink it, clip it or put
     * something over it, then trick a click into it. (The dropdown page checks this too, with the
     * browser's own visibility tracking where available.)
     */
    function isShown(el: HTMLElement) {
      const cs = getComputedStyle(el);
      const op = (e: Element) => Number(getComputedStyle(e).opacity);
      const plain = (v: string | undefined) => !v || v === 'none' || v === 'normal';
      const r = el.getBoundingClientRect();
      const extra = cs as unknown as Record<string, string | undefined>;
      if (!(el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true)) return false;
      if (op(el) < 0.9 || op(document.documentElement) < 0.9 || (document.body && op(document.body) < 0.9)) return false;
      if (!plain(cs.filter) || !plain(cs.transform) || !plain(cs.clipPath) || !plain(extra.maskImage) || !plain(extra.mixBlendMode))
        return false;
      if (cs.visibility !== 'visible' || cs.pointerEvents === 'none') return false;
      if (r.width < Math.min(WIDTH.compact, WIDTH.min, innerWidth - 16) - 2 || r.height < height - 2) return false; // shrunk
      if (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) return false; // pushed off screen
      // Nothing of the page's sits on top of it (in the middle, at least).
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top === el;
    }

    function groupRect(inputs: HTMLInputElement[]) {
      const rs = inputs.map((i) => i.getBoundingClientRect());
      const left = Math.min(...rs.map((r) => r.left));
      const right = Math.max(...rs.map((r) => r.right));
      const top = Math.min(...rs.map((r) => r.top));
      const bottom = Math.max(...rs.map((r) => r.bottom));
      return { left, right, top, bottom, width: right - left, height: bottom - top } as DOMRect;
    }

    const inTarget = (el: Element | null, t: Target) =>
      t.type === 'multi' ? t.inputs.includes(el as HTMLInputElement) : el === t.input;

    async function open(el: HTMLInputElement, t: Target) {
      if (anchor === el || (target?.type === 'multi' && t.type === 'multi' && target.inputs[0] === t.inputs[0])) return;
      // A code field in a small embedded frame: the dropdown can't leave the frame and would be cut
      // off. The shortcut, right-click and popup still reach the field.
      if (window !== window.top && (innerWidth < 260 || innerHeight < 170)) return;
      close();
      const mine = ++opening;
      anchor = el;
      target = t;
      const myNonce = crypto.randomUUID();
      await browser.runtime.sendMessage({ type: 'otpg:inlineOpen', nonce: myNonce });
      // Focus moved on (or another open/close happened) while we waited: don't leave a stray dropdown.
      if (mine !== opening || !inTarget(deepActive(), t)) {
        browser.runtime.sendMessage({ type: 'otpg:inlineClosed', nonce: myNonce }).catch(() => {});
        if (mine === opening) {
          anchor = null;
          target = undefined;
        }
        return;
      }
      nonce = myNonce;
      height = 64;
      compact = false;

      host = document.createElement('div');
      style(host, {
        all: 'initial',
        position: 'fixed',
        'z-index': '2147483647',
        margin: '0',
        padding: '0',
        border: '0',
        'border-radius': '12px',
        'box-shadow': '0 8px 28px rgba(0,0,0,.22)',
        background: 'transparent',
        inset: 'auto',
        display: 'block',
        opacity: '1',
        visibility: 'visible',
        'pointer-events': 'auto',
      });
      const shadow = host.attachShadow({ mode: 'closed' });
      const f = (frame = document.createElement('iframe'));
      f.title = 'OTP Grabber codes';
      f.setAttribute('allowtransparency', 'true');
      f.style.cssText = 'border:0;width:100%;height:100%;display:block;color-scheme:normal;background:transparent';
      // The nonce goes to our page by postMessage (addressed to the extension's origin), not in the
      // URL, where the website could see it.
      f.addEventListener('load', () => f.contentWindow?.postMessage({ otpgNonce: myNonce }, SUGGEST_ORIGIN));
      f.src = SUGGEST_URL;
      shadow.append(f);
      attachOnTop(host, el);
      position();
    }

    function close() {
      opening++;
      host?.remove();
      host = frame = null;
      anchor = null;
      target = undefined;
      if (nonce) browser.runtime.sendMessage({ type: 'otpg:inlineClosed', nonce }).catch(() => {});
      nonce = undefined;
    }

    /** Closes the dropdown for this field until the page reloads; focus goes back to the field. */
    function dismiss() {
      const el = anchor;
      const wasInMenu = !!host && (deepActive() === frame || document.activeElement === host);
      if (el) dismissed.add(el);
      close();
      if (wasInMenu) el?.focus();
    }

    function onFocus(el: EventTarget | null | undefined) {
      if (blocked || !(el instanceof HTMLInputElement) || dismissed.has(el)) return;
      const t = otpTargetFor(el);
      if (t) open(el, t);
      else if (el !== anchor) close();
    }
    // composedPath: a field inside a web component reports its host element as the target.
    // (Inside a closed one the event shows only the host, so ask for the focused element instead.)
    document.addEventListener('focusin', (e) => {
      const el = e.composedPath()[0];
      onFocus(el instanceof HTMLInputElement ? el : deepActive());
    }, true);
    // A code field autofocused before this script loaded (e.g. by a modal dialog) gets no focusin.
    onFocus(deepActive());

    document.addEventListener('focusout', () => {
      // Clicking into our iframe blurs the input; keep the menu open in that case.
      setTimeout(() => {
        const active = deepActive();
        if (!anchor || active === frame || document.activeElement === host) return;
        if (target && inTarget(active, target)) return;
        close();
      }, 150);
    }, true);

    document.addEventListener('keydown', (e) => {
      if (!host) return;
      if (e.key === 'Escape') {
        // This Esc is ours: don't let it also close the site's dialog.
        e.preventDefault();
        e.stopImmediatePropagation();
        dismiss();
      }
      // Arrow down from the field moves into the list of codes.
      if (e.key === 'ArrowDown' && !compact && target && inTarget(deepActive(), target)) {
        e.preventDefault();
        frame?.focus();
        frame?.contentWindow?.postMessage({ otpgFocus: true }, SUGGEST_ORIGIN);
      }
    }, true);

    addEventListener('scroll', position, true);
    addEventListener('resize', position);

    browser.runtime.onMessage.addListener((msg: PageMessage, _sender, sendResponse) => {
      if (msg.type === 'otpg:pageInfoChanged') void applyInfo();
      if (msg.type === 'otpg:inlineResize' && host) {
        height = Math.max(24, Math.min(600, Number(msg.height) || 64));
        compact = !!msg.compact;
        position();
      }
      if (msg.type === 'otpg:inlineClose') dismiss();
      if (msg.type === 'otpg:inlineHidden') {
        close();
        toast('The code menu was covered or hidden by the page, so nothing was filled.', 5000);
      }
      if (msg.type === 'otpg:inlineFill') {
        const t = target;
        const shown = !!host && isShown(host);
        close();
        let res: FillResult;
        if (!t) res = { ok: false, reason: 'noField' };
        else if (!shown) {
          res = { ok: false, reason: 'hidden' };
          toast('The code menu was covered or hidden by the page, so nothing was filled.', 5000);
        } else if (fillTarget(t, msg.code)) res = { ok: true };
        else {
          res = { ok: false, reason: 'rejected' };
          // The code itself is never written into the page's notices.
          toast("The page didn't accept the code. Copy it from the OTP Grabber popup and type it in.", 5000);
        }
        sendResponse(res);
      }
    });
  },
});
