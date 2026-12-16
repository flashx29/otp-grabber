// Outlook / Hotmail / Microsoft 365 via Microsoft Graph.
// Sign-in: OAuth 2.0 authorization code + PKCE in the browser's identity window.
// No client secret and no server: the Azure app is registered as a "Single-page application".
import type { FeedEntry } from './feed';

export const MS_CLIENT_ID: string | undefined = import.meta.env.WXT_MS_CLIENT_ID || undefined;
const AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const SCOPES = 'openid profile offline_access User.Read Mail.Read';
const STORE_KEY = 'outlookAccounts';

export interface OutlookAccount {
  email: string;
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  needsReconnect?: boolean;
}

export interface OutlookFeed {
  accountEmail: string;
  entries: FeedEntry[];
}

export class OutlookAuthError extends Error {}

export const redirectUri = () => browser.identity.getRedirectURL();

// ---------- storage ----------

export async function listOutlookAccounts(): Promise<OutlookAccount[]> {
  const { [STORE_KEY]: v } = await browser.storage.local.get(STORE_KEY);
  return Array.isArray(v) ? v : [];
}

async function saveAccount(acct: OutlookAccount) {
  const all = (await listOutlookAccounts()).filter((a) => a.email !== acct.email);
  await browser.storage.local.set({ [STORE_KEY]: [...all, acct] });
}

export async function removeOutlookAccount(email: string) {
  const all = (await listOutlookAccounts()).filter((a) => a.email !== email);
  await browser.storage.local.set({ [STORE_KEY]: all });
}

// ---------- PKCE helpers ----------

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randomString(len = 48) {
  return b64url(crypto.getRandomValues(new Uint8Array(len)));
}

async function challengeFor(verifier: string) {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
}

// ---------- sign-in ----------

/** Opens Microsoft's sign-in window (interactive) or tries it silently with the browser's Microsoft session. */
async function authorize(opts: { interactive: boolean; loginHint?: string }) {
  if (!MS_CLIENT_ID) throw new OutlookAuthError('Outlook is not configured (missing WXT_MS_CLIENT_ID).');
  const verifier = randomString();
  const state = randomString(16);
  const params = new URLSearchParams({
    client_id: MS_CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri(),
    response_mode: 'query',
    scope: SCOPES,
    state,
    code_challenge: await challengeFor(verifier),
    code_challenge_method: 'S256',
  });
  // Reconnecting a known account goes straight to it; a new connection shows the account picker.
  if (!opts.interactive) params.set('prompt', 'none');
  else if (!opts.loginHint) params.set('prompt', 'select_account');
  if (opts.loginHint) params.set('login_hint', opts.loginHint);

  const resultUrl = await browser.identity.launchWebAuthFlow({
    url: `${AUTH}/authorize?${params}`,
    interactive: opts.interactive,
  });
  if (!resultUrl) throw new OutlookAuthError('Sign-in was cancelled.');
  const result = new URL(resultUrl).searchParams;
  if (result.get('error')) throw new OutlookAuthError(result.get('error_description') ?? result.get('error')!);
  if (result.get('state') !== state) throw new OutlookAuthError('Sign-in state mismatch.');
  const code = result.get('code');
  if (!code) throw new OutlookAuthError('No authorization code returned.');

  return tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier });
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch(`${AUTH}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: MS_CLIENT_ID!, redirect_uri: redirectUri(), scope: SCOPES, ...body }),
  });
  const json = await res.json();
  if (!res.ok) throw new OutlookAuthError(json.error_description ?? `Token error ${res.status}`);
  return {
    accessToken: json.access_token as string,
    refreshToken: json.refresh_token as string | undefined,
    expiresAt: Date.now() + (Number(json.expires_in) - 60) * 1000,
  };
}

/** "Connect Outlook" / "Reconnect": interactive sign-in, then remember the account. */
export async function connectOutlook(reconnectEmail?: string): Promise<string> {
  const tokens = await authorize({ interactive: true, loginHint: reconnectEmail });
  const me = await graph<{ mail?: string; userPrincipalName?: string }>('/me?$select=mail,userPrincipalName', tokens.accessToken);
  const email = (me.mail || me.userPrincipalName || 'Outlook account').toLowerCase();
  await saveAccount({ email, ...tokens, needsReconnect: false });
  return email;
}

/** Valid access token: cached → refresh token → silent sign-in. Marks the account if all fail. */
async function accessTokenFor(acct: OutlookAccount): Promise<string> {
  if (acct.accessToken && acct.expiresAt && acct.expiresAt > Date.now()) return acct.accessToken;
  try {
    if (!acct.refreshToken) throw new OutlookAuthError('No refresh token');
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: acct.refreshToken });
    await saveAccount({ ...acct, ...t, refreshToken: t.refreshToken ?? acct.refreshToken, needsReconnect: false });
    return t.accessToken;
  } catch {
    try {
      const t = await authorize({ interactive: false, loginHint: acct.email });
      await saveAccount({ ...acct, ...t, needsReconnect: false });
      return t.accessToken;
    } catch {
      await saveAccount({ ...acct, accessToken: undefined, needsReconnect: true });
      throw new OutlookAuthError(`Reconnect ${acct.email}`);
    }
  }
}

// ---------- mail ----------

/** Microsoft asked us to slow down (HTTP 429/503 with Retry-After). */
class ThrottledError extends Error {
  constructor(public retryAfterMs: number) {
    super('Throttled');
  }
}
const pausedUntil = new Map<string, number>(); // account email -> time we may ask again

async function graph<T>(path: string, token: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${GRAPH}${path}`, { headers: { Authorization: `Bearer ${token}`, ...headers } });
  if (res.status === 401) throw new OutlookAuthError('Unauthorized');
  if (res.status === 429 || res.status === 503) {
    const secs = Number(res.headers.get('Retry-After'));
    throw new ThrottledError((Number.isFinite(secs) && secs > 0 ? Math.min(secs, 600) : 60) * 1000);
  }
  if (!res.ok) throw new Error(`Graph error ${res.status}`);
  return res.json();
}

interface GraphMessage {
  id: string;
  subject?: string;
  bodyPreview?: string;
  receivedDateTime: string;
  isDraft?: boolean;
  parentFolderId?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
}

// Outlook's bodyPreview is the first 255 characters, so a code near that point gets cut
// ("730264" -> "73026"). For those messages we read the plain text once.
const PREVIEW_LIMIT = 250;
const bodies = new Map<string, string>(); // message id -> text (per service-worker lifetime)

async function plainBody(id: string, token: string, maxChars: number): Promise<string | undefined> {
  if (bodies.has(id)) return bodies.get(id);
  try {
    const m = await graph<{ body?: { content?: string } }>(`/me/messages/${encodeURIComponent(id)}?$select=body`, token, {
      Prefer: 'outlook.body-content-type="text"',
    });
    const text = (m.body?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, maxChars);
    if (bodies.size > 200) bodies.clear();
    bodies.set(id, text);
    return text;
  } catch {
    return undefined;
  }
}

// Id of each account's Sent Items folder (per service-worker lifetime), to tell mail the user sent
// from mail they received from their own address (a test code, a forward to themselves).
const sentFolders = new Map<string, string>();
async function sentFolderId(email: string, token: string): Promise<string | undefined> {
  if (!sentFolders.has(email)) {
    try {
      const f = await graph<{ id?: string }>('/me/mailFolders/sentitems?$select=id', token);
      if (f.id) sentFolders.set(email, f.id);
    } catch (err) {
      if (err instanceof ThrottledError) throw err;
      return undefined; // can't tell: read everything rather than drop real codes
    }
  }
  return sentFolders.get(email);
}

/**
 * Recent received messages for every connected account that is still signed in. All folders,
 * so a code that landed in Junk or was moved by a rule is found; drafts and the Sent Items
 * folder are skipped.
 */
export async function fetchOutlookFeeds(
  sinceMs: number,
  skip: (email: string) => boolean = () => false,
  /** config: mail.outlookMessages / mail.outlookBodyChars */
  limits: { messages: number; bodyChars: number } = { messages: 15, bodyChars: 4000 },
): Promise<OutlookFeed[]> {
  const accounts = (await listOutlookAccounts()).filter((a) => !a.needsReconnect && !skip(a.email));
  const since = new Date(sinceMs).toISOString();
  const feeds: OutlookFeed[] = [];
  for (const acct of accounts) {
    if ((pausedUntil.get(acct.email) ?? 0) > Date.now()) continue;
    try {
      const token = await accessTokenFor(acct);
      const sentId = await sentFolderId(acct.email, token);
      const q = new URLSearchParams({
        $filter: `receivedDateTime ge ${since}`,
        $orderby: 'receivedDateTime desc',
        $top: String(limits.messages),
        $select: 'id,subject,bodyPreview,receivedDateTime,from,isDraft,parentFolderId',
      });
      const data = await graph<{ value: GraphMessage[] }>(`/me/messages?${q}`, token);
      const entries: FeedEntry[] = [];
      for (const m of data.value) {
        const from = (m.from?.emailAddress?.address ?? '').toLowerCase();
        if (m.isDraft || (sentId && m.parentFolderId === sentId)) continue;
        const preview = m.bodyPreview ?? '';
        const cut = preview.length >= PREVIEW_LIMIT;
        const body = cut ? await plainBody(m.id, token, limits.bodyChars) : undefined;
        entries.push({
          id: `ms:${acct.email}:${m.id}`,
          title: m.subject ?? '',
          summary: body ?? preview,
          summaryCut: body ? false : cut,
          issuedAt: Date.parse(m.receivedDateTime) || 0,
          authorName: m.from?.emailAddress?.name ?? '',
          authorEmail: from,
        });
      }
      feeds.push({ accountEmail: acct.email, entries });
    } catch (err) {
      // one broken account shouldn't hide codes from the others
      if (err instanceof ThrottledError) pausedUntil.set(acct.email, Date.now() + err.retryAfterMs);
    }
  }
  return feeds;
}
