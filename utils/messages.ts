import type { RemoteConfig } from './remoteConfig';

/** Answer of a content script to a fill request. */
export type FillResult = { ok: boolean; reason?: 'noField' | 'rejected' | 'hidden' | 'early' };

/** What content scripts need to know; they can't read the extension's storage themselves. */
export type PageInfo = { config: RemoteConfig; blocked: string[] };

/** background -> page (content scripts) */
export type PageMessage =
  // Notice in the top frame. Empty text hides it. `cancel` adds a Cancel button (stops the search).
  | { type: 'otpg:status'; text: string; sticky?: boolean; cancel?: boolean }
  // Answered with a FillResult. `clicked`: the user right-clicked a field, so that field gets the code.
  | { type: 'otpg:fill'; code: string; clicked?: boolean }
  // Asks before filling a code whose sender doesn't match the site. The code itself is not sent.
  | { type: 'otpg:confirm'; id: string; sender: string }
  | { type: 'otpg:pageInfoChanged' }
  // inline dropdown
  | { type: 'otpg:inlineResize'; height: number; compact?: boolean }
  | { type: 'otpg:inlineClose' }
  | { type: 'otpg:inlineHidden' }
  // Answered with a FillResult.
  | { type: 'otpg:inlineFill'; code: string };

/** offscreen document (Chrome) */
export type OffscreenMessage = { type: 'otpg:offscreenClearClipboard' };

/** popup / inline iframe / content scripts -> background */
export type BgMessage =
  // popup only
  | { type: 'otpg:getCodes' }
  | { type: 'otpg:connectOutlook'; email?: string }
  | { type: 'otpg:removeOutlook'; email: string }
  | { type: 'otpg:fillActiveTab'; id: string }
  | { type: 'otpg:getSuggestEnabled' }
  | { type: 'otpg:setSuggestEnabled'; enabled: boolean }
  | { type: 'otpg:copied' }
  // content scripts
  | { type: 'otpg:pageInfo' }
  | { type: 'otpg:cancelFill' }
  | { type: 'otpg:confirmedFill'; id: string }
  // inline dropdown
  // `nonce`: secret the content script hands to our iframe (postMessage), so a website that frames
  // suggest.html itself gets nothing from these.
  | { type: 'otpg:inlineOpen'; nonce: string }
  | { type: 'otpg:inlineClosed'; nonce: string }
  | { type: 'otpg:inlineContext'; nonce: string }
  | { type: 'otpg:inlineCodes'; nonce: string }
  | { type: 'otpg:inlineResize'; height: number; compact?: boolean; nonce: string }
  | { type: 'otpg:inlineClose'; nonce: string }
  | { type: 'otpg:inlineHidden'; nonce: string }
  | { type: 'otpg:inlineFill'; id: string; nonce: string }
  | { type: 'otpg:inlineNever'; nonce: string };
