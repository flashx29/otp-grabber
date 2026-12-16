// Protects our own menu and notices on a web page against clickjacking: a page could hide them,
// cover them, or slide them under the mouse just before a click.

/** How long our element must have stayed visible and in place before a click on it counts. */
export const STEADY_MS = 500;
/** Longer for "Fill anyway?": it is there to be read. */
export const CONFIRM_MS = 1000;

export type GuardResult = 'ok' | 'early' | 'hidden';
export type Box = { left: number; top: number; width: number; height: number };

export interface Guard {
  /** Can a click right now be trusted? `early`: it appeared or moved less than `ms` ago. */
  check(ms: number): GuardResult;
  stop(): void;
}

/** Inline styles with !important: the page's stylesheets can't restyle (hide, shrink, fade) our element. */
export function pin(el: HTMLElement, props: Record<string, string>) {
  for (const [k, v] of Object.entries(props)) el.style.setProperty(k, v, 'important');
}

/** Is the element really in front of the user, not faded, filtered, clipped, off screen or covered? */
export function isShown(el: HTMLElement): boolean {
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
  if (r.width < 40 || r.height < 20) return false;
  if (r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) return false;
  // Nothing of the page's sits on top of it: the middle and points near each corner.
  const root = el.getRootNode() as Document | ShadowRoot;
  const inset = 12;
  const xs = [r.left + inset, r.left + r.width / 2, r.right - inset];
  const ys = r.height > inset * 3 ? [r.top + inset, r.top + r.height / 2, r.bottom - inset] : [r.top + r.height / 2];
  return xs.every((x) => ys.every((y) => root.elementFromPoint(x, y) === el));
}

const same = (a: Box, b: Box, by: number) =>
  Math.abs(a.left - b.left) <= by &&
  Math.abs(a.top - b.top) <= by &&
  Math.abs(a.width - b.width) <= by &&
  Math.abs(a.height - b.height) <= by;

/**
 * Watches `el` until stop(). `placed` is where we put it: anywhere else means the page moved it.
 * `track`: also use Chrome's own visibility tracking (IntersectionObserver v2), which notices
 * covers that let clicks through.
 */
export function guard(el: HTMLElement, opts: { placed?: () => Box | undefined; track?: boolean } = {}): Guard {
  let since = performance.now();
  let last = el.getBoundingClientRect() as Box;
  let raf = 0;
  let tracked: boolean | undefined;
  let observer: IntersectionObserver | undefined;

  const reset = () => {
    since = performance.now();
  };
  const sample = () => {
    const now = el.getBoundingClientRect() as Box;
    if (!same(now, last, 1)) reset();
    last = now;
  };
  const tick = () => {
    sample();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  // The tab or window was just uncovered (e.g. a pop-up over it closed on the first of two clicks).
  addEventListener('focus', reset);
  document.addEventListener('visibilitychange', reset);

  if (opts.track && typeof IntersectionObserverEntry !== 'undefined' && 'isVisible' in IntersectionObserverEntry.prototype) {
    observer = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1] as (IntersectionObserverEntry & { isVisible?: boolean }) | undefined;
        const visible = !!e?.isIntersecting && !!e.isVisible;
        if (visible !== tracked) reset();
        tracked = visible;
      },
      { threshold: [0.95], trackVisibility: true, delay: 100 } as IntersectionObserverInit,
    );
    observer.observe(el);
  }

  return {
    check(ms) {
      sample(); // also catches a move that hasn't been painted yet
      const want = opts.placed?.();
      if (!isShown(el) || (want && !same(last, want, 2))) {
        reset();
        return 'hidden';
      }
      if (performance.now() - since < ms) return 'early';
      return observer && !tracked ? 'hidden' : 'ok';
    },
    stop() {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      removeEventListener('focus', reset);
      document.removeEventListener('visibilitychange', reset);
    },
  };
}
