import { describe, expect, it } from 'vitest';
import { parseFeed } from '@/utils/feed';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed version="0.3" xmlns="http://purl.org/atom/ns#">
<title>Gmail - Inbox for someone@gmail.com</title>
<fullcount>2</fullcount>
<entry>
<title>[GitHub] Please verify your device</title>
<summary>Verification code: 482913 If you did not attempt to sign in &amp; ...</summary>
<link rel="alternate" href="http://mail.google.com/mail?account_id=someone@gmail.com&amp;message_id=18f&amp;view=conv" type="text/html" />
<modified>2026-11-20T10:00:00Z</modified>
<issued>2026-11-20T10:00:00Z</issued>
<id>tag:gmail.google.com,2004:1800000000000000001</id>
<author><name>GitHub</name><email>NoReply@GitHub.com</email></author>
</entry>
<entry>
<title>Sign in to Slack</title>
<summary>Click the button below to sign in</summary>
<issued>2026-11-20T10:01:00Z</issued>
<id>tag:gmail.google.com,2004:1800000000000000002</id>
<author><name>Slack</name><email>feedback@slack.com</email></author>
</entry>
</feed>`;

describe('parseFeed', () => {
  const feed = parseFeed(XML, 0);

  it('reads the account and entries', () => {
    expect(feed.accountEmail).toBe('someone@gmail.com');
    expect(feed.entries).toHaveLength(2);
  });

  it('decodes fields and lowercases the sender', () => {
    const [e] = feed.entries;
    expect(e?.title).toBe('[GitHub] Please verify your device');
    expect(e?.summary).toContain('sign in & ...');
    expect(e?.authorEmail).toBe('noreply@github.com');
    expect(e?.issuedAt).toBe(Date.parse('2026-11-20T10:00:00Z'));
  });
});
