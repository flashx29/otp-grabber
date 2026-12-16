// Chrome only: service workers have no DOM, so clipboard clearing happens here.
import { clearClipboardIn } from '@/utils/clipboard';
import type { OffscreenMessage } from '@/utils/messages';

browser.runtime.onMessage.addListener((msg: OffscreenMessage, _sender, sendResponse) => {
  if (msg?.type !== 'otpg:offscreenClearClipboard') return;
  sendResponse(clearClipboardIn(document));
});
