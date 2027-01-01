import { describe, expect, it } from 'vitest';
import { transform, __unsafeHTML } from 'ultrahtml';
import sanitize from 'ultrahtml/transformers/sanitize';
import swap from 'ultrahtml/transformers/swap';
import { groupAdjacentCards } from '../../src/lib/blog/group-cards';
import { renderObsidianBody } from '../../scripts/lib/blog-sync.mjs';
import { decodeAttrs, parseBookmarkFields } from '../../src/lib/blog/block-props';

const card = (kind: string, id: string) => `<blog-card kind="${kind}" id="${id}" data-fallback="fb-${kind}-${id}"></blog-card>`;

function countGroups(html: string): number {
    return (html.match(/class="blog-card-group"/g) || []).length;
}

async function runPipeline(html: string) {
    const grouped = groupAdjacentCards(html);
    const received: Array<{ tag: string; props: Record<string, string> }> = [];
    const components: Record<string, (props: Record<string, string>) => Promise<unknown>> = {};
    for (const tag of ['blog-card', 'blog-bookmark', 'ogcard']) {
        components[tag] = async (props: Record<string, string>) => {
            received.push({ tag, props });
            return __unsafePromiseTag(tag, props);
        };
    }
    const out = await transform(grouped, [
        sanitize({ allowComponents: true, allowCustomElements: true }),
        swap(components)
    ]);
    return { grouped, out, received };
}

function __unsafePromiseTag(tag: string, props: Record<string, string>) {
    return __unsafeHTML(`<article class="rendered-${tag}" data-kind="${props.kind || ''}"></article>`);
}

describe('groupAdjacentCards：正文连续同类型卡片归组', () => {
    it('空字符串与非标签输入原样返回', () => {
        expect(groupAdjacentCards('')).toBe('');
        expect(groupAdjacentCards('纯文本没有标签')).toBe('纯文本没有标签');
    });

    it('连续 2 张同类型 blog-card 包进一个分组，属性完整保留', () => {
        const out = groupAdjacentCards(`${card('strava', 'a')}\n\n${card('strava', 'b')}`);
        expect(countGroups(out)).toBe(1);
        expect(out).toContain('data-card-group="strava"');
        const match = out.match(/<div class="blog-card-group"[^>]*>([\s\S]*?)<\/div>/)!;
        expect(match[1]).toContain('id="a"');
        expect(match[1]).toContain('id="b"');
    });

    it('连续 3 张同类型卡片放在同一个组里（奇数张自然流）', () => {
        const html = [card('reading', '1'), card('reading', '2'), card('reading', '3')].join('\n');
        const out = groupAdjacentCards(html);
        expect(countGroups(out)).toBe(1);
        const inner = out.match(/<div class="blog-card-group"[^>]*>([\s\S]*?)<\/div>/)![1];
        expect(inner.match(/<blog-card\b/g)).toHaveLength(3);
    });

    it('不同 kind 不合并；运动 → 观影 → 运动各自保持独立', () => {
        const html = [card('strava', '1'), card('media', '2'), card('strava', '3')].join('\n');
        expect(groupAdjacentCards(html)).toBe(html);
        expect(countGroups(groupAdjacentCards(html))).toBe(0);
    });

    it('A-A-B-A-A 中两组 A 各自成组，不跨不同 kind 合并', () => {
        const html = [card('strava', '1'), card('strava', '2'), card('media', 'm'), card('strava', '3'), card('strava', '4')].join('\n');
        const out = groupAdjacentCards(html);
        expect(countGroups(out)).toBe(2);
        const groups = out.match(/<div class="blog-card-group"[^>]*>[\s\S]*?<\/div>/g)!;
        expect(groups[0]).toContain('id="2"');
        expect(groups[0]).not.toContain('id="3"');
        expect(groups[1]).toContain('id="3"');
        expect(groups[1]).not.toContain('id="2"');
    });

    it('间隔纯空白、空 <p>、<p>&nbsp;</p> 或 Ghost HTML 注释不断开，且空 <p> 不占网格格位', () => {
        const html = [
            card('strava', 'a'),
            '<!--kg-card-end: html-->\n<!--kg-card-begin: html-->',
            '<p></p>',
            '<p>&nbsp;</p>',
            card('strava', 'b')
        ].join('\n\n');
        const out = groupAdjacentCards(html);
        expect(countGroups(out)).toBe(1);
        const inner = out.match(/<div class="blog-card-group"[^>]*>([\s\S]*?)<\/div>/)![1];
        expect(inner).toContain('<!--kg-card-end: html-->');
        expect(inner).not.toContain('<p>');
    });

    it('中间有正文段落、标题或图片即断开分组', () => {
        expect(countGroups(groupAdjacentCards(`${card('strava', '1')}\n<p>补充说明</p>\n${card('strava', '2')}`))).toBe(0);
        expect(countGroups(groupAdjacentCards(`${card('strava', '1')}\n<h2>标题</h2>\n${card('strava', '2')}`))).toBe(0);
        expect(countGroups(groupAdjacentCards(`${card('strava', '1')}\n<figure><img src="a.jpg"></figure>\n${card('strava', '2')}`))).toBe(0);
    });

    it('单张卡片不包裹、输出与输入一致；含文字+卡片同段也不拆段落', () => {
        const single = card('strava', 'solo');
        expect(groupAdjacentCards(single)).toBe(single);
        const mixed = `<p>前文${single}</p>`;
        expect(groupAdjacentCards(mixed)).toBe(mixed);
    });

    it('独立成段的单张同类型卡片（<p>包卡片）也能相邻成组', () => {
        const out = groupAdjacentCards(`<p>${card('media', 'm1')}</p>\n<p>${card('media', 'm2')}</p>`);
        expect(countGroups(out)).toBe(1);
        expect(out).not.toContain('<p>');
    });

    it('post、music 与 memo 默认保留单列，不参与多列分组', () => {
        const html = [
            card('post', 'p1'),
            card('post', 'p2'),
            card('music', 'm1'),
            card('music', 'm2'),
            card('memo', 'mm1'),
            card('memo', 'mm2')
        ].join('\n');
        expect(groupAdjacentCards(html)).toBe(html);
        expect(countGroups(groupAdjacentCards(`${card('post', 'a')}\n${card('post', 'b')}`))).toBe(0);
    });

    it('bookmark 与 ogcard 连续出现也不包裹，保持原 HTML 不变', () => {
        const bm = (u: string) => `<blog-bookmark data-fields="{&quot;url&quot;:&quot;${u}&quot;,&quot;title&quot;:&quot;T&quot;}"></blog-bookmark>`;
        const og = (u: string) => `<ogcard href="${u}"></ogcard>`;

        const bmHtml = `${bm('https://a.com/?x=1&y=2')}\n${bm('https://b.com/')}`;
        const bmOut = groupAdjacentCards(bmHtml);
        expect(bmOut).toBe(bmHtml);
        expect(countGroups(bmOut)).toBe(0);
        expect(bmOut).not.toContain('data-card-group');

        const ogHtml = `${og('https://a.com/')}\n${og('https://b.com/')}`;
        const ogOut = groupAdjacentCards(ogHtml);
        expect(ogOut).toBe(ogHtml);
        expect(countGroups(ogOut)).toBe(0);
        expect(ogOut).not.toContain('data-card-group');

        const mixedHtml = `${bm('https://a.com')}\n${og('https://b.com')}`;
        expect(groupAdjacentCards(mixedHtml)).toBe(mixedHtml);
        expect(countGroups(groupAdjacentCards(mixedHtml))).toBe(0);
    });

    it('neodb、health 同类型连续卡片可分组', () => {
        expect(countGroups(groupAdjacentCards(`${card('neodb', 'n1')}\n${card('neodb', 'n2')}`))).toBe(1);
        expect(countGroups(groupAdjacentCards(`${card('health', 'h1')}\n${card('health', 'h2')}`))).toBe(1);
    });

    it('跳过 <pre>、<code>、<script>、<style> 内部，不误改代码示例', () => {
        const snippet = `${card('strava', 'x')}\n${card('strava', 'y')}`;
        const inPre = `<pre><code>${snippet.replace(/</g, '&lt;')}</code></pre>`;
        expect(groupAdjacentCards(inPre)).toBe(inPre);

        const scriptRaw = `<script>const s = '${snippet}';</script>`;
        expect(groupAdjacentCards(scriptRaw)).toBe(scriptRaw);

        const mixed = `<pre><code>${snippet.replace(/</g, '&lt;')}</code></pre>\n${snippet}`;
        expect(countGroups(groupAdjacentCards(mixed))).toBe(1);
    });

    it('包在 <p> 里的连续 bookmark / ogcard 保持原段落结构，不拆段也不包组', () => {
        const ogHtml = `<p><ogcard href="https://a.com"></ogcard></p>\n<p><ogcard href="https://b.com"></ogcard></p>`;
        expect(groupAdjacentCards(ogHtml)).toBe(ogHtml);
        expect(countGroups(groupAdjacentCards(ogHtml))).toBe(0);

        const bmHtml = `<p><blog-bookmark data-fields="{}"></blog-bookmark></p>\n<p><blog-bookmark data-fields="{}"></blog-bookmark></p>`;
        expect(groupAdjacentCards(bmHtml)).toBe(bmHtml);
        expect(countGroups(groupAdjacentCards(bmHtml))).toBe(0);
    });

    it('renderObsidianBody 真实短代码产物 + ultrahtml sanitize/swap 管线集成：属性实体不二次转义、卡片顺序不变', async () => {
        const md = [
            '```card', 'kind: strava', 'id: act-1', 'fallback: 跑步 & "晨跑"', '```',
            '```card', 'kind: strava', 'id: act-2', 'fallback: 骑行 <B>', '```',
            '```card', 'kind: music', 'id: mus-1', '```',
            '```card', 'kind: music', 'id: mus-2', '```',
            '```bookmark', 'url: https://example.com/path?a=1&b=2', 'title: A & B "引号"', '```',
            '```bookmark', 'url: https://example.com/next?x=9&y=8', 'title: 第二条', '```',
            '<ogcard href="https://neodb.social/movie/1?a=1&amp;b=2"></ogcard>',
            '<ogcard href="https://neodb.social/movie/2"></ogcard>'
        ].join('\n');
        const source = renderObsidianBody(md);
        const { out, received } = await runPipeline(source);

        expect(countGroups(out)).toBe(1);
        expect(out).toContain('data-card-group="strava"');
        expect(out).not.toContain('data-card-group="music"');
        expect(out).not.toContain('data-card-group="bookmark"');
        expect(out).not.toContain('data-card-group="ogcard"');

        const cards = received.filter((r) => r.tag === 'blog-card');
        expect(cards.map((c) => decodeAttrs(c.props, ['kind', 'id'] as const).id)).toEqual(['act-1', 'act-2', 'mus-1', 'mus-2']);
        expect(decodeAttrs(cards[0].props, ['data-fallback'] as const)['data-fallback']).toBe('跑步 & "晨跑"');
        expect(decodeAttrs(cards[1].props, ['data-fallback'] as const)['data-fallback']).toBe('骑行 <B>');

        const bms = received.filter((r) => r.tag === 'blog-bookmark').map((r) => parseBookmarkFields(r.props['data-fields']));
        expect(bms).toHaveLength(2);
        expect(bms[0].url).toBe('https://example.com/path?a=1&b=2');
        expect(bms[0].title).toBe('A & B "引号"');
        expect(bms[1].url).toBe('https://example.com/next?x=9&y=8');

        const ogs = received.filter((r) => r.tag === 'ogcard');
        expect(ogs).toHaveLength(2);
        expect(ogs[0].props.href).toBe('https://neodb.social/movie/1?a=1&amp;b=2');
        expect(ogs[1].props.href).toBe('https://neodb.social/movie/2');
    });

    it('ogcard 在 ultrahtml 管线中保持单列不包组，swap 正常且 href 属性不损坏', async () => {
        const html = '<!--kg-card-begin: html-->\n<ogcard href="https://neodb.social/movie/1?a=1&amp;b=2"></ogcard>\n<ogcard href="https://neodb.social/movie/2"></ogcard>\n<!--kg-card-end: html-->';
        const { out, received } = await runPipeline(html);
        expect(countGroups(out)).toBe(0);
        expect(out).not.toContain('blog-card-group');
        expect(received).toHaveLength(2);
        expect(received[0].props.href).toBe('https://neodb.social/movie/1?a=1&amp;b=2');
        expect(received[1].props.href).toBe('https://neodb.social/movie/2');
    });
});
