// Injected on demand (right-click menu, shortcut, popup) — never on every page.
// It goes into every frame of the tab: the background picks the frame with the code field,
// and shows its notices in the top frame.
import type { FillResult, PageMessage } from '@/utils/messages';
import {
  deepActive, fillTarget, findTarget, hideToast, otpTargetFor, setFieldRules, setSiteSelectors, targetAt, toast, toastButtons, usable,
} from '@/utils/otpField';
import { CONFIRM_MS, guard } from '@/utils/guard';
import { getPageInfo } from '@/utils/pageInfo';
import { selectorsFor } from '@/utils/remoteConfig';

export default defineContentScript({
  registration: 'runtime',
  main() {
    const w = window as unknown as { __otpGrabber?: boolean; __otpGrabberProbe?: () => Promise<{ score: number; host: string }> };
    if (w.__otpGrabber) return;
    w.__otpGrabber = true;
    // Fill requests arrive right after injection; wait for the site rules first.
    const ready = getPageInfo()
      .then(({ config }) => {
        setSiteSelectors(selectorsFor(location.hostname, config));
        setFieldRules(config.field);
      })
      .catch(() => {});

    const focusedInput = () => {
      const a = deepActive();
      return a instanceof HTMLInputElement && usable(a) ? a : null;
    };

    // How good a place this frame is for a code (asked by the background in every frame):
    // 3 = the focused field is a code field, 2 = the page has one, 1 = just a focused field.
    w.__otpGrabberProbe = () =>
      ready.then(() => {
        const focused = focusedInput();
        const score = focused && otpTargetFor(focused) ? 3 : findTarget(null) ? 2 : focused && document.hasFocus() ? 1 : 0;
        return { score, host: location.hostname };
      });

    function doFill(code: string, clicked?: boolean): FillResult {
      const focused = focusedInput();
      // Right-click menu: the field the user clicked gets the code, whatever it looks like.
      const target = clicked && focused ? targetAt(focused) : findTarget(focused);
      if (!target) return { ok: false, reason: 'noField' };
      return fillTarget(target, code) ? { ok: true } : { ok: false, reason: 'rejected' };
    }

    function showStatus(msg: Extract<PageMessage, { type: 'otpg:status' }>) {
      if (!msg.text) return hideToast();
      const { el, body } = toast(msg.text, msg.sticky ? 0 : 5000);
      if (msg.cancel)
        toastButtons(body, [
          {
            label: 'Cancel',
            onClick: () => {
              el.remove();
              browser.runtime.sendMessage({ type: 'otpg:cancelFill' }).catch(() => {});
            },
          },
        ]);
    }

    // The code is not on the page yet: it is only sent here after "Fill".
    function confirmFill(id: string, sender: string) {
      const { el, body } = toast(`A code from ${sender} arrived, but that sender doesn't match this site. Fill it anyway?`, 0);
      const watch = guard(el, { track: true });
      const done = () => {
        watch.stop();
        el.remove();
      };
      toastButtons(body, [
        { label: 'Cancel', onClick: done },
        {
          label: 'Fill',
          primary: true,
          onClick: () => {
            const state = watch.check(CONFIRM_MS);
            if (state === 'early') return; // it only just appeared, or the page moved it: click again
            done();
            if (state === 'hidden') {
              toast('The question was covered or hidden by the page, so nothing was filled.', 5000);
              return;
            }
            browser.runtime.sendMessage({ type: 'otpg:confirmedFill', id }).catch(() => {});
          },
        },
      ]);
    }

    browser.runtime.onMessage.addListener((msg: PageMessage, _sender, sendResponse) => {
      if (msg.type === 'otpg:status') showStatus(msg);
      if (msg.type === 'otpg:confirm') confirmFill(msg.id, msg.sender);
      if (msg.type === 'otpg:fill') {
        ready.then(() => sendResponse(doFill(msg.code, msg.clicked)));
        return true; // answer comes later
      }
    });
  },
});
