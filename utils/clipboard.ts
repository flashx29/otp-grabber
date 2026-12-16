/** Popup setting: empty the clipboard a minute after Copy (on unless switched off). */
export const CLEAR_CLIPBOARD_KEY = 'clearClipboard';

/**
 * Empties the clipboard from a document context (Chrome offscreen document or
 * Firefox's background page). Uses a copy event so no text selection is needed.
 */
export function clearClipboardIn(doc: Document): boolean {
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', '');
    e.preventDefault();
  };
  doc.addEventListener('copy', onCopy);
  try {
    return doc.execCommand('copy');
  } finally {
    doc.removeEventListener('copy', onCopy);
  }
}
