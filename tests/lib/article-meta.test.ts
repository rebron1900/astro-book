import { describe, expect, it } from 'vitest';
import { estimateReadingMinutes, formatArticleDate } from '../../src/lib/article-meta';

describe('article-meta', () => {
    it('按中文字 + 英文词估算阅读时长（与草稿 4 min 对齐）', () => {
        // 973 个中文 + 58 个英文/数字词 ≈ 1031 单位，按 260/分钟约 4 分钟
        const cjk = '字'.repeat(973);
        const words = Array.from({ length: 58 }, (_, i) => `word${i}`).join(' ');
        expect(estimateReadingMinutes(`<p>${cjk} ${words}</p>`)).toBe(4);
    });

    it('忽略标签、脚本、样式与实体，空内容返回 0', () => {
        expect(estimateReadingMinutes('')).toBe(0);
        expect(estimateReadingMinutes('<script>var a = 1;</script><style>.a{}</style>')).toBe(0);
        expect(estimateReadingMinutes('<p>短句</p>')).toBe(1);
        expect(estimateReadingMinutes('<p>&nbsp;&amp;</p>')).toBe(0);
    });

    it('只取发布日期前 10 位，非法值返回空串', () => {
        expect(formatArticleDate('2026-03-29T10:41:09.000+08:00')).toBe('2026-03-29');
        expect(formatArticleDate('2026-03-29')).toBe('2026-03-29');
        expect(formatArticleDate(null)).toBe('');
        expect(formatArticleDate('')).toBe('');
    });
});
