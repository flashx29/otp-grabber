import { describe, expect, it } from 'vitest';
import { accountKey, getPausedAccounts, setWatching } from '@/utils/accounts';

describe('account watch switch', () => {
  it('keeps Gmail and Outlook apart for the same address', () => {
    expect(accountKey('gmail', 'Me@Gmail.com')).toBe('gmail:me@gmail.com');
    expect(accountKey('outlook', 'me@gmail.com')).not.toBe(accountKey('gmail', 'me@gmail.com'));
  });

  it('pauses and resumes an account', async () => {
    await setWatching('outlook', 'me@gmail.com', false);
    let paused = await getPausedAccounts();
    expect(paused.has('outlook:me@gmail.com')).toBe(true);
    expect(paused.has('gmail:me@gmail.com')).toBe(false);

    await setWatching('outlook', 'me@gmail.com', true);
    paused = await getPausedAccounts();
    expect(paused.size).toBe(0);
  });
});
