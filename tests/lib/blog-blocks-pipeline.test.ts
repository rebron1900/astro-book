import { describe, expect, it } from 'vitest';
import { transform, __unsafeHTML } from 'ultrahtml';
import sanitize from 'ultrahtml/transformers/sanitize';
import swap from 'ultrahtml/transformers/swap';
import { renderObsidianBody } from '../../scripts/lib/blog-sync.mjs';
import { decodeAttrs, parseBookmarkFields, parseGalleryImages, parsePhotosParams } from '../../src/lib/blog/block-props';
import { decodeHtmlAttr } from '../../src/lib/blog/block-tags';
import { sanitizeExternalUrl } from '../../src/lib/blog/safe-url';

/**
 * 回归：线上 blog-* 短代码在 astro-remote / ultrahtml 管线下拿到的属性仍是转义文本
 * （ultrahtml 不解码属性实体），组件必须自行解码一次。
 *
 * 这里用与 astro-remote `html()` 相同的 transform 管线（sanitize + swap）跑
 * renderObsidianBody 的真实产物，记录组件实际收到的 props，再用组件共用的
 * block-props 解析，断言不为空、不双重转义。
 */

interface Captured {
    [tag: string]: Array<Record<string, string>>;
}

async function runPipeline(markdown: string): Promise<{ html: string; props: Captured }> {
    const source = renderObsidianBody(markdown);
    const props: Captured = {};
    const tags = ['blog-gallery', 'blog-photos', 'blog-card', 'blog-bookmark', 'blog-embed', 'blog-video'];
    const components: Record<string, (props: Record<string, string>, ...children: any[]) => Promise<any>> = {};
    for (const tag of tags) {
        components[tag] = async (received: Record<string, string>) => {
            (props[tag] ??= []).push(received);
            return __unsafeHTML(`<${tag}-rendered></${tag}-rendered>`);
        };
    }
    const html = await transform(source, [sanitize({ allowComponents: true, allowCustomElements: true }), swap(components)]);
    return { html, props };
}

const esc = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

describe('blog-* 属性实体：astro-remote/ultrahtml 真实管线', () => {
    const markdown = [
        '前文',
        '',
        '```gallery',
        'https://cdn.example/a.jpg?w=1&h=2 | 图一',
        'https://cdn.example/b.jpg | A & B',
        '```',
        '',
        '```photos',
        'album: jieqi',
        'tags: [山川, 城市]',
        'limit: 4',
        '```',
        '',
        '```card',
        'kind: post',
        'id: 12yue-du-shu',
        'fallback: 读书记录 & 备份',
        '```',
        '',
        '```bookmark',
        'url: https://example.com/path?a=1&b=2',
        'title: A & B "引号"',
        'description: 描述 & 细节',
        '```',
        '',
        '```embed',
        'src: http://music.163.com/outchain/player?type=2&id=441552&auto=1',
        'title: 网易云 & 播放器',
        '```',
        '',
        '```video',
        'src: https://cdn.example/v.mp4?token=a&exp=1',
        'poster: https://cdn.example/p.jpg?x=1&y=2',
        '```'
    ].join('\n');

    it('组件收到的原始属性确实带实体（根因可复现）', async () => {
        const { props } = await runPipeline(markdown);
        expect(props['blog-gallery'][0]['data-images']).toContain('&quot;');
        expect(props['blog-embed'][0].src).toContain('&amp;');
        expect(props['blog-embed'][0].src).not.toContain('&id=');
    });

    it('gallery：解码后图片列表非空且 URL 为真实 &', async () => {
        const { props } = await runPipeline(markdown);
        const images = parseGalleryImages(props['blog-gallery'][0]['data-images']);
        expect(images).toHaveLength(2);
        expect(images[0].src).toBe('https://cdn.example/a.jpg?w=1&h=2');
        expect(images[1].alt).toBe('A & B');
        for (const image of images) expect(esc(image.src)).not.toContain('&amp;amp;');
    });

    it('photos：解码后参数可解析，ids/筛选不丢失', async () => {
        const { props } = await runPipeline(markdown);
        const params = parsePhotosParams(props['blog-photos'][0]['data-params']);
        expect(params).toMatchObject({ album: 'jieqi', tags: ['山川', '城市'], limit: 4 });
    });

    it('card：kind/id/fallback 解码后可用，fallback 不残留实体', async () => {
        const { props } = await runPipeline(markdown);
        const decoded = decodeAttrs(props['blog-card'][0], ['kind', 'id', 'data-fallback'] as const);
        expect(decoded.kind).toBe('post');
        expect(decoded.id).toBe('12yue-du-shu');
        expect(decoded['data-fallback']).toBe('读书记录 & 备份');
    });

    it('bookmark：链接与标题解码后正确，sanitize 放行真实 URL', async () => {
        const { props } = await runPipeline(markdown);
        const fields = parseBookmarkFields(props['blog-bookmark'][0]['data-fields']);
        expect(fields.url).toBe('https://example.com/path?a=1&b=2');
        expect(sanitizeExternalUrl(fields.url)).toBe(fields.url);
        expect(fields.title).toBe('A & B "引号"');
        expect(new URL(fields.url).searchParams.get('b')).toBe('2');
    });

    it('embed：查询串只转义一层，iframe src 不会出现 &amp;amp;', async () => {
        const { props } = await runPipeline(markdown);
        const decoded = decodeAttrs(props['blog-embed'][0], ['src', 'title'] as const);
        const src = sanitizeExternalUrl(decoded.src);
        expect(src).toBe('http://music.163.com/outchain/player?type=2&id=441552&auto=1');
        expect(new URL(src).searchParams.get('id')).toBe('441552');
        const rendered = `<iframe src="${esc(src)}">`;
        expect(rendered).toContain('&amp;id=441552');
        expect(rendered).not.toContain('&amp;amp;');
        expect(decoded.title).toBe('网易云 & 播放器');
    });

    it('video：src/poster 解码后可用，不双重转义', async () => {
        const { props } = await runPipeline(markdown);
        const decoded = decodeAttrs(props['blog-video'][0], ['src', 'poster'] as const);
        expect(sanitizeExternalUrl(decoded.src)).toBe('https://cdn.example/v.mp4?token=a&exp=1');
        expect(sanitizeExternalUrl(decoded.poster)).toBe('https://cdn.example/p.jpg?x=1&y=2');
        expect(esc(decoded.src)).not.toContain('&amp;amp;');
    });

    it('img：Ghost 导出属性里的数字实体（&#x3D;）解码一次', async () => {
        const source = '<p><img src="https://cdn.example/x?u=1&amp;v=2" alt="A &amp; B"></p>';
        const captured: Record<string, string> = {};
        await transform(source, [
            sanitize({ allowComponents: true, allowCustomElements: true }),
            swap({
                img: async (received: Record<string, string>) => {
                    Object.assign(captured, received);
                    return __unsafeHTML('<img>');
                }
            })
        ]);
        expect(decodeHtmlAttr(captured.src)).toBe('https://cdn.example/x?u=1&v=2');
        expect(decodeHtmlAttr(captured.alt)).toBe('A & B');
        // Ghost JSON 里的 `s&#x3D;400&amp;v&#x3D;4` 解一次即恢复成真实查询串
        expect(decodeHtmlAttr('https://a/u?s&#x3D;400&amp;v&#x3D;4')).toBe('https://a/u?s=400&v=4');
    });

    it('非法 JSON 明确报错而不是静默渲染空块', () => {
        expect(() => parseGalleryImages('not-json')).toThrow(/gallery 块 data-images 不是合法 JSON/);
        expect(() => parsePhotosParams('{oops}')).toThrow(/photos 块 data-params 不是合法 JSON/);
        expect(() => parseBookmarkFields('[1,2]')).toThrow();
    });
});
