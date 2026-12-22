import { describe, expect, it } from 'vitest';
import * as ts from '../../src/lib/blog/block-tags';
import * as mjs from '../../scripts/lib/block-tags.mjs';

/**
 * 脚本层（.mjs）与前端层（.ts）各有一份镜像实现，必须逐例一致：
 * 属性顺序/引号风格/实体转义/缺失属性都不能让两边解析出不同结果。
 */
const CASES = [
    '<blog-card kind="post" id="hello">',
    '<blog-card id="hello" kind="post">',
    "<blog-card id='hello' kind='post'>",
    '<blog-card data-fallback="备份 &amp; 说明" id="hello" kind="memo">',
    '<blog-card kind="memo" id="m1" data-fallback="x">',
    '<blog-photos data-params="{&quot;ids&quot;:[&quot;a&quot;,&quot;b&quot;]}"></blog-photos>',
    '<blog-photos class="x" data-params="{&quot;album&quot;:&quot;jieqi&quot;}">',
    '<blog-gallery data-images="[]" />',
    '<blog-card>',
    '<blog-card kind="post">',
    '<blog-card id="x">'
];

describe('block-tags：属性解析（与属性顺序无关）', () => {
    it('脚本层与前端层解析结果完全一致', () => {
        for (const html of CASES) {
            expect(mjs.parseTagAttributes(html)).toEqual(ts.parseTagAttributes(html));
            expect(mjs.findBlockTags(html, 'blog-card')).toEqual(ts.findBlockTags(html, 'blog-card'));
        }
    });

    it('属性重排后仍按名称取到值', () => {
        const a = mjs.parseTagAttributes('<blog-card kind="post" id="hello">') as Record<string, string>;
        const b = mjs.parseTagAttributes('<blog-card id="hello" kind="post">') as Record<string, string>;
        expect(a).toEqual(b);
        expect(b.kind).toBe('post');
        expect(b.id).toBe('hello');
    });

    it('实体转义解码一次且不重复解码', () => {
        const attrs = mjs.parseTagAttributes('<blog-card kind="memo" data-fallback="A &amp; B &quot;q&quot;">') as Record<string, string>;
        expect(attrs['data-fallback']).toBe('A & B "q"');
        // 双重转义只解一层：&amp;quot; -> &quot;（保留字面文本，不二次解码成引号）
        expect(ts.decodeHtmlAttr('&amp;quot;')).toBe('&quot;');
        expect(ts.decodeHtmlAttr('&amp;amp;')).toBe('&amp;');
    });

    it('数字实体（十进制/十六进制）与 Ghost 导出属性一致解码', () => {
        const escaped = '<img src="https://avatars3.githubusercontent.com/u/2178663?s&#x3D;400&amp;v&#x3D;4">';
        const attrs = ts.parseTagAttributes(escaped);
        expect(attrs.src).toBe('https://avatars3.githubusercontent.com/u/2178663?s=400&v=4');
        expect(mjs.parseTagAttributes(escaped)).toEqual(attrs);
        expect(ts.decodeHtmlAttr('a&#61;b&#x26;c&nbsp;d')).toBe('a=b&c\u00a0d');
        expect(ts.decodeHtmlAttr('&#x1F600;')).toBe('\u{1F600}');
        // 非法码点原样保留，不抛错
        expect(ts.decodeHtmlAttr('&#0;&#x110000;')).toBe('&#0;&#x110000;');
    });

    it('findBlockElements 找到完整块并按属性名取参', () => {
        const html = '<p>前</p><blog-card id="m1" kind="memo" data-fallback="f">内容</blog-card><p>后</p>';
        const found = mjs.findBlockElements(html, 'blog-card') as Array<{ block: string; attrs: Record<string, string> }>;
        expect(found).toHaveLength(1);
        expect(found[0].attrs).toMatchObject({ kind: 'memo', id: 'm1', 'data-fallback': 'f' });
        expect(found[0].block).toContain('</blog-card>');
        expect(ts.findBlockElements(html, 'blog-card')).toEqual(found);
    });
});
