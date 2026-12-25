import { describe, expect, it } from 'vitest';
import {
    encodeWikiAnchor,
    linkKeysForPath,
    mapWikiSegments,
    parseWikiLink,
    replaceWikiLinks
} from '../../scripts/lib/wikilink.mjs';
import { buildGardenBacklinkIndex } from '../../src/lib/garden/backlinks';
import { buildBlogBacklinkIndex } from '../../src/lib/blog/backlinks';

describe('wikilink：解析与保护区域', () => {
    it('解析目标、锚点、别名，未解析时降级别名或末尾段', () => {
        const withAlias = parseWikiLink('55-Blog/2017/桌面美化.md#小节 | 桌面美化');
        expect(withAlias.target).toBe('55-Blog/2017/桌面美化.md');
        expect(withAlias.anchor).toBe('小节');
        expect(withAlias.alias).toBe('桌面美化');
        expect(withAlias.fallback).toBe('桌面美化');

        const plain = parseWikiLink('22-Knowledge/AI/Agent.md');
        expect(plain.target).toBe('22-Knowledge/AI/Agent.md');
        expect(plain.fallback).toBe('Agent');
        // 锚点编码：空格与 Markdown 链接敏感字符（如 `)`、`'`）都要转义
        expect(encodeWikiAnchor('a b)c')).toBe('a%20b%29c');
        expect(encodeWikiAnchor("x'y")).toBe('x%27y');
    });

    it('跳过围栏代码、行内代码与 <pre>/<code>/<script>/<style> 区域', () => {
        const input = [
            '正文 [[目标]] 和 [[Note#小节|别名]]',
            '行内 `[[inline]]` 与 <code>[[html-code]]</code>',
            '<script>const marker = [[xL, baseY]];</script>',
            '<pre>[[预]]</pre>',
            '<style>/* [[css-link]] */</style>',
            '```js',
            'const fence = [[fence-link]];',
            '```',
            '~~~',
            '[[tilde-link]]',
            '~~~',
            '结尾 [[ok]]'
        ].join('\n');
        const output = replaceWikiLinks(input, (link) => `<${link.target}>`);
        expect(output).toContain('<目标>');
        expect(output).toContain('<Note>');
        expect(output).toContain('<ok>');
        for (const untouched of [
            '`[[inline]]`',
            '<code>[[html-code]]</code>',
            'const marker = [[xL, baseY]];',
            '<pre>[[预]]</pre>',
            '/* [[css-link]] */',
            'const fence = [[fence-link]];',
            '[[tilde-link]]'
        ]) {
            expect(output).toContain(untouched);
        }
    });

    it('info string 含反引号的行内多反引号不算围栏，真实围栏仍跳过', () => {
        const input = [
            '```code``` 见 [[after-inline]]',
            '```js',
            'const real = [[in-fence]];',
            '```',
            '结尾 [[tail]]'
        ].join('\n');
        const output = replaceWikiLinks(input, (link) => `<${link.target}>`);
        expect(output).toContain('```code``` 见 <after-inline>');
        expect(output).toContain('const real = [[in-fence]];');
        expect(output).toContain('结尾 <tail>');
    });

    it('多行 HTML 保护区只在闭合标签之前保护，闭合标签同一行后面的链接继续解析', () => {
        const input = [
            '<script>',
            'const marker = [[xL, baseY]];',
            '</script> 正文 [[after-close]]',
            '<script>[[again]]</script> 尾部 [[tail-ok]]'
        ].join('\n');
        const output = replaceWikiLinks(input, (link) => `<${link.target}>`);
        expect(output).toContain('const marker = [[xL, baseY]];');
        expect(output).toContain('</script> 正文 <after-close>');
        expect(output).toContain('<script>[[again]]</script> 尾部 <tail-ok>');
    });

    it('可指定额外处理代码区（花园同步的既有行为），HTML 保护区仍跳过', () => {
        const input = ['```image-layout-f', '![[x.jpg]]', '```', '<script>[[script]]</script>'].join('\n');
        const output = replaceWikiLinks(
            input,
            (link) => `[${link.target}]`,
            { regions: ['text', 'fence', 'inline-code'] }
        );
        expect(output).toContain('[x.jpg]');
        expect(output).toContain('<script>[[script]]</script>');
    });

    it('mapWikiSegments 标记区域，linkKeysForPath 支持路径/文件名/文件夹笔记', () => {
        const regions: string[] = [];
        mapWikiSegments('a `b` <script>c</script>\n```\nd\n```', (text: string, region: string) => {
            if (text.trim()) regions.push(region);
            return text;
        });
        expect(regions).toContain('text');
        expect(regions).toContain('inline-code');
        expect(regions).toContain('html');
        expect(regions).toContain('fence');

        expect(linkKeysForPath('55-Blog/2017/桌面美化.md')).toEqual(['55-blog/2017/桌面美化', '桌面美化']);
        expect(linkKeysForPath('22-Knowledge/工具/obsidian/index.md')).toEqual([
            '22-knowledge/工具/obsidian/index',
            'obsidian',
            '22-knowledge/工具/obsidian'
        ]);
    });
});

describe('跨区反向链接索引', () => {
    it('花园反链合并花园内部来源与博客来源', () => {
        const index = buildGardenBacklinkIndex(
            {
                notes: [
                    { id: 'note-a', title: '笔记 A', links: ['note-b'] },
                    { id: 'note-b', title: '笔记 B', links: ['note-b'] }
                ]
            },
            { posts: [{ slug: 'post-c', title: '博客 C', outbound: { garden: ['note-b'] } }] },
            'obsidian'
        );
        const entries = index.get('note-b') ?? [];
        expect(entries.map((entry) => `${entry.kind}:${entry.id}`).sort()).toEqual(['blog:post-c', 'garden:note-a']);
        expect(entries.map((entry) => entry.href).sort()).toEqual(['/garden/note-a/', '/post-c/']);
        // 自链不算反链
        expect((index.get('note-b') ?? []).some((entry) => entry.id === 'note-b')).toBe(false);
    });

    it('BLOG_SOURCE=ghost 时不纳入残留的 blog-obsidian.json 来源', () => {
        const linkMap = { notes: [{ id: 'note-a', title: '笔记 A', links: [] }, { id: 'note-b', title: '笔记 B' }] };
        const snapshot = { posts: [{ slug: 'post-c', title: '博客 C', outbound: { garden: ['note-b'] } }] };
        const ghost = buildGardenBacklinkIndex(linkMap, snapshot, 'ghost');
        expect(ghost.get('note-b') ?? []).toEqual([]);
        const obsidian = buildGardenBacklinkIndex(linkMap, snapshot, 'obsidian');
        expect((obsidian.get('note-b') ?? []).map((entry) => `${entry.kind}:${entry.id}`)).toEqual(['blog:post-c']);
    });

    it('博客反链合并博客内部来源与花园来源', () => {
        const index = buildBlogBacklinkIndex(
            {
                posts: [{ slug: 'post-a', title: 'A', outbound: { blog: ['post-b', 'post-a'] } }],
                pages: [{ slug: 'about', title: '关于', outbound: { blog: ['post-b'] } }]
            },
            { notes: [{ id: 'garden-x', title: '花园 X', blogLinks: ['post-b'] }] }
        );
        const entries = index.get('post-b') ?? [];
        expect(entries.map((entry) => `${entry.kind}:${entry.id}`).sort()).toEqual([
            'blog:about',
            'blog:post-a',
            'garden:garden-x'
        ]);
        expect(entries.map((entry) => entry.href).sort()).toEqual(['/about/', '/garden/garden-x/', '/post-a/']);
        // 自链不算反链
        expect((index.get('post-a') ?? []).length).toBe(0);
    });
});
