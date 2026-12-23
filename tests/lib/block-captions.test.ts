import { describe, expect, it } from 'vitest';
import { attachBlockCaptions, cleanCaptionText } from '../../src/lib/blog/block-captions';

describe('block-captions', () => {
    it('将紧随 blog-gallery 的 <p><em>…</em></p> 折叠进 data-caption', () => {
        const html = `<blog-gallery data-images="[{&quot;src&quot;:&quot;https://a.jpg&quot;}]"></blog-gallery>\n\n\n\n<p><em>沙棘小坡</em></p>`;
        const out = attachBlockCaptions(html);
        expect(out).toBe(`<blog-gallery data-images="[{&quot;src&quot;:&quot;https://a.jpg&quot;}]" data-caption="沙棘小坡"></blog-gallery>`);
    });

    it('清理图注首部的 Markdown 有序列表反斜杠转义残留', () => {
        expect(cleanCaptionText('\\1. 抓到的萤火虫 2. 在瓶子里一闪一闪的萤火虫')).toBe('1. 抓到的萤火虫 2. 在瓶子里一闪一闪的萤火虫');
        expect(cleanCaptionText('\\普通反斜杠')).toBe('\\普通反斜杠');
    });

    it('不吞掉非 <em> 的正文段落，也不覆盖已有 data-caption', () => {
        const prose = `<blog-gallery data-images="[]"></blog-gallery>\n<p>夜晚的营地很漂亮。</p>`;
        expect(attachBlockCaptions(prose)).toBe(prose);

        const existing = `<blog-gallery data-images="[]" data-caption="已有"></blog-gallery>\n<p><em>新图注</em></p>`;
        expect(attachBlockCaptions(existing)).toBe(existing);
    });

    it('正确转义 data-caption 中的实体，避免二次编码或破坏属性', () => {
        const html = `<blog-gallery data-images="[]"></blog-gallery>\n<p><em>A &amp; B &quot;C&quot;</em></p>`;
        expect(attachBlockCaptions(html)).toBe(`<blog-gallery data-images="[]" data-caption="A &amp; B &quot;C&quot;"></blog-gallery>`);
    });

    it('含内嵌标签的 gallery 图注段落保守跳过', () => {
        const html = `<blog-gallery data-images="[]"></blog-gallery>\n<p><em>见 <a href="https://example.com">链接</a></em></p>`;
        expect(attachBlockCaptions(html)).toBe(html);
    });

    it('将紧随宽图 figure 的 <p><em>…</em></p> 折叠进 <figcaption>', () => {
        const html = `<figure class="kg-card kg-image-card kg-width-wide"><img src="https://a.jpg" alt=""></figure>\n<p><em>\\1. 宽图说明</em></p>`;
        expect(attachBlockCaptions(html)).toBe(
            `<figure class="kg-card kg-image-card kg-width-wide"><img src="https://a.jpg" alt=""><figcaption>1. 宽图说明</figcaption></figure>`
        );
    });
});
