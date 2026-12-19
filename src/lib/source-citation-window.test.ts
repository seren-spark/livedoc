import { expect, it } from 'vitest';
import { sourceCitationWindow } from './citation-location';

it('定位四万字之后的重复片段，保留上下文', () => {
  const before = '证据' + '甲'.repeat(50000);
  const text = before + '证据下一行';
  expect(sourceCitationWindow(text, { snippet: '证据', startOffset: before.length, endOffset: text.length }))
    .toMatchObject({ status: 'found', start: before.length, match: '证据', after: '下一行' });
  expect(sourceCitationWindow(text, { snippet: '证据' }).status).toBe('ambiguous');
  expect(sourceCitationWindow(text, { snippet: '下一行', startOffset: 3, endOffset: 10 }))
    .toMatchObject({ status: 'found', start: text.length - 3 });
  expect(sourceCitationWindow(text, { snippet: '未找到' }).status).toBe('missing');
});
