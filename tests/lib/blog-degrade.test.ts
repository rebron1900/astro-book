import { describe, expect, it } from 'vitest';
import { degradeShortcodesHtml, degradeShortcodesText, stripShortcodeFences } from '../../src/lib/blog/degrade';

describe('下游降级：短代码 → 友好 HTML / 纯文本', () => {
    const html = [
        '<p>正文</p>',
        '<blog-gallery data-images="[{&quot;src&quot;:&quot;https://cdn.example/a.jpg&quot;,&quot;alt&quot;:&quot;图&quot;}]"></blog-gallery>',
        '<blog-photos data-params="{&quot;album&quot;:&quot;jieqi&quot;,&quot;tags&quot;:[&quot;山&quot;]}"></blog-photos>',
        '<blog-card kind="post" id="hello" data-fallback="备用文案"></blog-card>',
        '<blog-bookmark data-fields="{&quot;url&quot;:&quot;https://example.com&quot;,&quot;title&quot;:&quot;示例&quot;,&quot;description&quot;:&quot;描述&quot;}"></blog-bookmark>',
        '<blog-embed src="https://player.bilibili.com/x" title="视频"></blog-embed>',
        '<blog-video src="https://cdn.example/v.mp4"></blog-video>'
    ].join('');

    it('HTML 降级保留链接与图片，去掉所有 blog-* 标签', () => {
        const out = degradeShortcodesHtml(html);
        expect(out).toContain('<img src="https://cdn.example/a.jpg" alt="图"');
        expect(out).toContain('href="/photos/?album=jieqi&amp;tags=%E5%B1%B1"');
        expect(out).toContain('https://example.com');
        expect(out).toContain('示例');
        expect(out).toContain('https://player.bilibili.com/x');
        expect(out).toContain('https://cdn.example/v.mp4');
        expect(out).toContain('备用文案');
        expect(out).not.toMatch(/<\/?blog-/);
        expect(out).not.toContain('```');
    });

    it('纯文本降级不漏出围栏语法', () => {
        const raw = '前言\n```gallery\nhttps://cdn.example/a.jpg | 图\n```\n```photos\nalbum: jieqi\n```\n```card\nkind: post\nid: hello\n```\n结尾';
        const out = degradeShortcodesText(`<p>正文</p>${html}`);
        expect(out).not.toContain('```');
        expect(out).not.toMatch(/<\/?blog-/);
        const fenced = degradeShortcodesText(raw);
        expect(fenced).not.toContain('```');
        expect(fenced).toContain('https://cdn.example/a.jpg');
    });

    it('stripShortcodeFences 把未闭合围栏标记行也清掉', () => {
        expect(stripShortcodeFences('a\n```card\nkind: post')).not.toContain('```');
        expect(stripShortcodeFences('```bookmark\nurl: https://x.test\n```')).toBe('https://x.test');
    });
});
