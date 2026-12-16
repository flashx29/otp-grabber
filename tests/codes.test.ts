import { describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { markUsed, pickCode, type FoundCode } from '@/utils/codes';

const code = (o: Partial<FoundCode>): FoundCode => ({
  id: o.id ?? Math.random().toString(36),
  code: '123456',
  sender: 'noreply@example.com',
  senderName: 'Example',
  subject: 'Your code',
  receivedAt: 1000,
  ...o,
});

describe('pickCode', () => {
  const gh = code({ id: 'gh', code: '111111', sender: 'noreply@github.com', receivedAt: 900 });
  const other = code({ id: 'x', code: '222222', sender: 'noreply@shop.ro', receivedAt: 1000 });

  it('prefers the sender matching the site', () => {
    expect(pickCode([other, gh], 'github.com')).toEqual({ code: gh, matched: true });
  });

  it('falls back to the newest code, flagged as unmatched', () => {
    expect(pickCode([other, gh], 'gitlab.com')).toEqual({ code: other, matched: false });
  });

  it('skips used codes and codes older than notBefore', () => {
    const used = code({ id: 'u', used: true, sender: 'noreply@github.com' });
    expect(pickCode([used], 'github.com')).toBeUndefined();
    expect(pickCode([gh], 'github.com', 950)).toBeUndefined();
  });
});

describe('markUsed', () => {
  it('marks a cached code as used', async () => {
    await fakeBrowser.storage.session.set({ codes: [code({ id: 'a' }), code({ id: 'b' })] });
    await markUsed('a');
    const { usedCodeIds } = await fakeBrowser.storage.session.get('usedCodeIds');
    expect(usedCodeIds).toContain('a');
    expect(usedCodeIds).not.toContain('b');
  });
});
