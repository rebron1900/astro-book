import { describe, expect, it } from 'vitest';
import { clamp, escapeHtml, escapeHtmlAttr, pad2 } from '../../src/lib/utils/format';

describe('基础格式化与转义工具（src/lib/utils/format.ts）', () => {
    it('pad2 对个位数补零并保持多位数不变', () => {
        expect(pad2(0)).toBe('00');
        expect(pad2(5)).toBe('05');
        expect(pad2(9)).toBe('09');
        expect(pad2(10)).toBe('10');
        expect(pad2(123)).toBe('123');
    });

    it('clamp 正确钳制上下界、浮点、负区间与极值边界', () => {
        expect(clamp(5, 0, 10)).toBe(5);
        expect(clamp(-3, 0, 10)).toBe(0);
        expect(clamp(15, 0, 10)).toBe(10);
        expect(clamp(0, 0, 10)).toBe(0);
        expect(clamp(10, 0, 10)).toBe(10);
        expect(clamp(-5, -10, -2)).toBe(-5);
        expect(clamp(-12, -10, -2)).toBe(-10);
        expect(clamp(0, -10, -2)).toBe(-2);
        expect(clamp(3, 3, 3)).toBe(3);
        expect(clamp(0.25, 0, 1)).toBe(0.25);
        expect(clamp(Number.POSITIVE_INFINITY, 0, 100)).toBe(100);
        expect(clamp(Number.NEGATIVE_INFINITY, 0, 100)).toBe(0);
        expect(Number.isNaN(clamp(Number.NaN, 0, 10))).toBe(true);
    });

    it('escapeHtml 完整转义 & < > " 与单引号，并容错空值和非字符串', () => {
        expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
        expect(escapeHtml(`''""&&<<>>`)).toBe('&#39;&#39;&quot;&quot;&amp;&amp;&lt;&lt;&gt;&gt;');
        expect(escapeHtml(`<img src=x onerror="alert('xss')">`)).toBe('&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;');
        expect(escapeHtml('')).toBe('');
        expect(escapeHtml(null)).toBe('');
        expect(escapeHtml(undefined)).toBe('');
        expect(escapeHtml(0)).toBe('0');
        expect(escapeHtml(42)).toBe('42');
        expect(escapeHtml(false)).toBe('false');
        expect(escapeHtml('普通中文 123')).toBe('普通中文 123');
    });

    it('escapeHtmlAttr 与 escapeHtml 保持一致的属性转义边界（含单引号）', () => {
        expect(escapeHtmlAttr(`"hello" & 'world' <1>`)).toBe('&quot;hello&quot; &amp; &#39;world&#39; &lt;1&gt;');
        expect(escapeHtmlAttr(`'single'`)).toBe('&#39;single&#39;');
        expect(escapeHtmlAttr(null)).toBe('');
        expect(escapeHtmlAttr(undefined)).toBe('');
    });
});
