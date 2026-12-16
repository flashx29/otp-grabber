// Reads Gmail's Atom feed (unread inbox mail) using the browser's existing
// Gmail session. No OAuth: the user just has to be signed into Gmail.

const GMAIL = 'https://mail.google.com';

export interface FeedEntry {
  id: string;
  title: string;
  summary: string;
  issuedAt: number; // ms epoch
  authorName: string;
  authorEmail: string;
  /** true: summary is a cut-off preview; false: complete text; unset: guess from the text */
  summaryCut?: boolean;
}

export interface Feed {
  accountIndex: number;
  accountEmail?: string;
  entries: FeedEntry[];
}

export class NotSignedInError extends Error {}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

function tag(xml: string, name: string): string {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m?.[1] ? decode(m[1]) : '';
}

/** Parses the Atom XML with regexes (DOMParser isn't available in a service worker). */
export function parseFeed(xml: string, accountIndex: number): Feed {
  const title = tag(xml, 'title'); // "Gmail - Inbox for me@gmail.com"
  const accountEmail = /[\w.+-]+@[\w.-]+/.exec(title)?.[0];
  const entries: FeedEntry[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) {
    const e = m[1] ?? '';
    const author = tag(e, 'author');
    entries.push({
      id: tag(e, 'id'),
      title: tag(e, 'title'),
      summary: tag(e, 'summary'),
      issuedAt: Date.parse(tag(e, 'issued') || tag(e, 'modified')) || 0,
      authorName: tag(author, 'name'),
      authorEmail: tag(author, 'email').toLowerCase(),
    });
  }
  return { accountIndex, accountEmail, entries };
}

export async function fetchFeed(accountIndex: number): Promise<Feed> {
  const url = `${GMAIL}/mail/u/${accountIndex}/feed/atom`;
  const res = await fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
  if (res.status === 401 || res.status === 403) throw new NotSignedInError(`Not signed in at /u/${accountIndex}`);
  if (res.url && new URL(res.url).origin !== GMAIL) throw new NotSignedInError('Redirected to sign-in');
  if (!res.ok) throw new Error(`Gmail feed error ${res.status}`);
  const xml = await res.text();
  if (!xml.includes('<feed')) throw new NotSignedInError('Unexpected response (not signed in?)');
  return parseFeed(xml, accountIndex);
}

/**
 * Fetches feeds for every signed-in account (/u/0, /u/1, ...).
 * Gmail serves the last account again for out-of-range indexes, so stop on a repeat.
 */
export async function fetchAllFeeds(maxAccounts = 6): Promise<Feed[]> {
  const feeds: Feed[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < maxAccounts; i++) {
    let feed: Feed;
    try {
      feed = await fetchFeed(i);
    } catch (err) {
      if (i === 0) throw err;
      break;
    }
    const key = feed.accountEmail ?? `#${i}`;
    if (seen.has(key)) break;
    seen.add(key);
    feeds.push(feed);
  }
  return feeds;
}
