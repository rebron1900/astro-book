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

describe('下游降级：属性顺序与 photos 参数兜底', () => {
    it('card 的 kind/id/data-fallback 任意顺序都能降级出文案', () => {
        const a = degradeShortcodesHtml('<blog-card kind="post" id="hello" data-fallback="备用文案"></blog-card>');
        const b = degradeShortcodesHtml('<blog-card data-fallback="备用文案" id="hello" kind="post"></blog-card>');
        // 属性顺序不同但语义相同 → 降级结果必须完全一致
        expect(a).toBe(b);
        expect(a).not.toMatch(/<\/?blog-/);
        expect(a).toContain('备用文案');
        // 完全不写 fallback 也要有可读文案（tag 语法不能漏出）
        const bare = degradeShortcodesHtml('<blog-card id="hello" kind="post"></blog-card>');
        expect(bare).not.toMatch(/<\/?blog-/);
        expect(bare.length).toBeGreaterThan(0);
    });

    it('photos 围栏纯文本降级不泄露 YAML 参数', () => {
        const out = degradeShortcodesText('正文\n```photos\nalbum: jieqi\nlimit: 9\n```\n结尾');
        expect(out).not.toContain('album:');
        expect(out).not.toContain('limit:');
        expect(out).toContain('正文');
    });

    it('bookmark/embed/video 属性重排仍能降级', () => {
        const html =
            '<blog-bookmark data-fields="{&quot;title&quot;:&quot;示例&quot;,&quot;url&quot;:&quot;https://example.com&quot;}"></blog-bookmark>' +
            '<blog-embed title="视频" src="https://player.bilibili.com/x"></blog-embed>' +
            '<blog-video src="https://cdn.example/v.mp4"></blog-video>';
        const out = degradeShortcodesHtml(html);
        expect(out).toContain('https://example.com');
        expect(out).toContain('https://player.bilibili.com/x');
        expect(out).toContain('https://cdn.example/v.mp4');
        expect(out).not.toMatch(/<\/?blog-/);
    });
});
