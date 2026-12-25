import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
    buildBlogSnapshot,
    collectPublishedBlogLinks,
    deriveExcerpt,
    parseFrontmatter,
    parseNoteFile,
    renderObsidianBody
} from '../../scripts/lib/blog-sync.mjs';
import { resolveBlogSource } from '../../src/lib/blog/source';
import tocGen from '../../src/lib/toc';

const temps: string[] = [];
afterEach(() => {
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeVault(files: Record<string, string>) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'blog-sync-'));
    temps.push(dir);
    for (const [rel, content] of Object.entries(files)) {
        const full = path.join(dir, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content, 'utf8');
    }
    return dir;
}

describe('sync-blog：Markdown 渲染与短代码', () => {
    it('gallery/photos/card/bookmark/embed/video 渲染为自定义元素，callout 渲染为 HTML', () => {
        const html = renderObsidianBody(
            [
                '```gallery',
                'https://cdn.example/a.jpg | 图一',
                'https://cdn.example/b.jpg',
                '```',
                '',
                '```photos',
                'album: jieqi',
                'limit: 4',
                'tags: [山川, 城市]',
                'tagMode: and',
                '```',
                '',
                '```card',
                'kind: post',
                'id: 12yue-du-shu',
                'fallback: 读书记录',
                '```',
                '',
                '```bookmark',
                'url: https://example.com',
                'title: 示例',
                '```',
                '',
                '```embed',
                'src: https://player.bilibili.com/player.html?aid=1',
                'title: 视频',
                '```',
                '',
                '```video',
                'src: https://cdn.example/v.mp4',
                'poster: https://cdn.example/p.jpg',
                '```',
                '',
                '> [!info] 提示',
                '> 正文内容'
            ].join('\n')
        );
        expect(html).toContain('<blog-gallery');
        expect(html).toContain('data-images=');
        expect(html).toContain('<blog-photos');
        expect(html).toContain('tagMode');
        expect(html).toContain('<blog-card kind="post" id="12yue-du-shu" data-fallback="读书记录"></blog-card>');
        expect(html).toContain('<blog-bookmark');
        expect(html).toContain('<blog-embed');
        expect(html).toContain('<blog-video');
        expect(html).toContain('class="callout callout-info"');
        expect(html).toContain('提示');
        expect(html).not.toContain('```');
    });

    it('photos 非法 sort/tagMode/limit 报错；card 非法 kind 报错', () => {
        expect(() => renderObsidianBody('```photos\nsort: random\n```')).toThrow();
        expect(() => renderObsidianBody('```photos\ntagMode: xor\n```')).toThrow();
        expect(() => renderObsidianBody('```photos\nlimit: 0\n```')).toThrow();
        expect(() => renderObsidianBody('```card\nkind: unknown\nid: x\n```')).toThrow();
    });

    it('parseFrontmatter 保留带时区日期字符串，Date 对象转 ISO', () => {
        const { data, body } = parseFrontmatter('---\ntitle: 标题\npublished_at: "1900-01-01T16:16:00.000+07:36"\n---\n正文');
        expect((data as any).published_at).toBe('1900-01-01T16:16:00.000+07:36');
        expect(body.trim()).toBe('正文');
    });

    it('deriveExcerpt 去除 Markdown/短代码并截断', () => {
        expect(deriveExcerpt('# 标题\n\n这是 `正文` [链接](https://x.test) 。\n```gallery\nhttps://a.jpg\n```', 20)).toBe('标题 这是 正文 链接 。');
    });
});

describe('sync-blog：Vault 解析、draft/status 与 slug 强校验', () => {
    const baseFront = 'slug: hello\ntitle: 你好\n';

    it('解析文章与正文页，跳过 draft/status，默认摘要截取', () => {
        const vault = makeVault({
            '55-Blog/2026/hello.md': `---\n${baseFront}tags: [随笔]\nplaces: [五台山]\nalbums: [徒步]\nfullwidth: true\n---\n\n正文第一段。`,
            '55-Blog/2026/draft.md': '---\nslug: draft-one\ntitle: 草稿\ndraft: true\n---\n草稿正文',
            '55-Blog/2026/private.md': '---\nslug: private-one\ntitle: 私密\nstatus: private\n---\n私密正文',
            '55-Blog/_pages/about.md': '---\nslug: about\ntitle: 关于\n---\n关于正文'
        });
        const { snapshot, report } = buildBlogSnapshot({ vaultDir: vault });
        expect(snapshot.posts.map((p: any) => p.slug)).toEqual(['hello']);
        expect(snapshot.pages.map((p: any) => p.slug)).toEqual(['about']);
        expect(report.skippedDrafts.length).toBe(2);
        const post = snapshot.posts[0];
        expect(post.excerpt).toBe('正文第一段。');
        expect(post.tags.map((t: any) => [t.name, t.visibility])).toEqual([
            ['随笔', 'public'],
            ['#地点-五台山', 'internal'],
            ['#相册-徒步', 'internal'],
            ['#page-fullwidth', 'internal']
        ]);
    });

    it('缺少 slug 或 slug 重复（强校验）直接报错', () => {
        const missing = makeVault({ '55-Blog/2026/a.md': '---\ntitle: 无 slug\n---\n正文' });
        expect(() => buildBlogSnapshot({ vaultDir: missing })).toThrow(/缺少 slug/);
        const dup = makeVault({
            '55-Blog/2025/a.md': '---\nslug: same\ntitle: A\n---\n正文',
            '55-Blog/2026/b.md': '---\nslug: same\ntitle: B\n---\n正文'
        });
        expect(() => buildBlogSnapshot({ vaultDir: dup })).toThrow(/slug 唯一性校验失败/);
    });

    it('parseNoteFile 保留空摘要的默认截取与 reading_time 估算', () => {
        const parsed = parseNoteFile('---\nslug: s\ntitle: T\n---\n' + '字'.repeat(600), { filePath: 'a.md' });
        expect(parsed.post.excerpt.length).toBeGreaterThan(0);
        expect(parsed.post.reading_time).toBe(2);
    });
});

describe('sync-blog CLI 隐私 fail-closed', () => {
    it('引用非公开/不存在条目时退出 1 且不写产物', () => {
        const vault = makeVault({
            '55-Blog/2026/bad.md': '---\nslug: bad-privacy\ntitle: 坏引用\n---\n\n```photos\nids: [ph_missing]\n```\n'
        });
        const out = path.join(vault, 'out.json');
        const result = spawnSync(process.execPath, ['scripts/sync-blog.mjs', '--vault', vault, '--out', out], {
            cwd: process.cwd(),
            encoding: 'utf8'
        });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('fail-closed 隐私校验失败');
        expect(existsSync(out)).toBe(false);
    });
});

describe('sync-blog：wikilink 出链解析与跨区记录', () => {
    it('解析博客/花园链接与别名锚点，未发布目标降级，代码与 script 不误伤', () => {
        const vault = makeVault({
            '55-Blog/2026/a.md': [
                '---',
                'slug: a',
                'title: A',
                '---',
                '',
                '正文 [[55-Blog/2026/b|B 文]] 与 [[2026/b#小节]] 与 [[AliasB]]。',
                '',
                '花园 [[22-Knowledge/note]]，未发布 [[55-Blog/未发布/私密路径|可读别名]]。',
                '',
                '```js',
                'const fence = [[fence-link]];',
                '```',
                '',
                '<script>const marker = [[xL, baseY]];</script>',
                '',
                '> [!note] 提示',
                '> 嵌套 [[b#段落]]'
            ].join('\n'),
            '55-Blog/2026/b.md': '---\nslug: b\ntitle: B\naliases: [AliasB]\n---\n\nB 正文',
            '55-Blog/2026/draft.md': '---\nslug: secret-draft\ntitle: 秘密草稿\ndraft: true\n---\n秘密正文',
            '55-Blog/_pages/about.md': '---\nslug: about\ntitle: 关于\n---\n关于 [[a]]'
        });
        const gardenLinkMap = {
            notes: [{ id: '22-knowledge/note', title: '花园笔记' }],
            keys: { '22-knowledge/note': '22-knowledge/note' }
        };
        const { snapshot, report } = buildBlogSnapshot({ vaultDir: vault, gardenLinkMap });
        const postA = snapshot.posts.find((p: any) => p.slug === 'a') as any;
        expect(postA).toBeTruthy();
        expect(postA.html).toContain('<a class="link-internal" href="/b/">B 文</a>');
        expect(postA.html).toContain('<a class="link-internal" href="/b/#%E5%B0%8F%E8%8A%82">b</a>');
        expect(postA.html).toContain('<a class="link-internal" href="/b/">AliasB</a>');
        expect(postA.html).toContain('<a class="link-internal" href="/garden/22-knowledge/note/">note</a>');
        expect(postA.html).toContain('<a class="link-internal" href="/b/#%E6%AE%B5%E8%90%BD">b</a>');
        // 未发布目标只留别名，路径不泄漏
        expect(postA.html).toContain('可读别名');
        expect(postA.html).not.toContain('55-Blog/未发布');
        expect(postA.html).not.toContain('私密路径');
        // 代码区与 <script> 原样保留
        expect(postA.html).toContain('const fence = [[fence-link]];');
        expect(postA.html).toContain('const marker = [[xL, baseY]];');
        expect(postA.outbound).toEqual({ garden: ['22-knowledge/note'], blog: ['b'] });
        expect(report.skippedDrafts.map((item: any) => item.slug)).toEqual(['secret-draft']);
        expect(snapshot.posts.map((p: any) => p.slug)).not.toContain('secret-draft');

        // 花园同步使用的公开博客键表：包含已发布路径/标题/别名，不含草稿
        const blogKeys = collectPublishedBlogLinks(vault);
        expect(blogKeys.get('55-blog/2026/b')?.slug).toBe('b');
        expect(blogKeys.get('aliasb')?.slug).toBe('b');
        expect(blogKeys.get('55-blog/_pages/about')?.kind).toBe('page');
        expect(blogKeys.has('55-blog/2026/draft')).toBe(false);
        expect(blogKeys.has('secret-draft')).toBe(false);
    });

    it('collectPublishedBlogLinks 过滤空 slug，不登记空键', () => {
        const vault = makeVault({
            '55-Blog/2026/ok.md': '---\nslug: ok\ntitle: 正常\n---\n正文',
            '55-Blog/2026/no-slug.md': '---\ntitle: 漏填 slug\n---\n正文'
        });
        const blogKeys = collectPublishedBlogLinks(vault);
        expect(blogKeys.get('55-blog/2026/ok')?.slug).toBe('ok');
        const slugs = [...new Set([...blogKeys.values()].map((target: any) => target.slug))];
        expect(slugs).toEqual(['ok']);
        expect(slugs.every((slug: string) => slug.length > 0)).toBe(true);
    });
});

describe('sync-blog：标题锚点 id 与 TOC 对齐', () => {
    it('为 h2–h4 生成与 Ghost 一致的编码 id，重复标题追加 -1', () => {
        const html = renderObsidianBody(
            [
                '## 观影系统从硬盘转为115网盘',
                '',
                '### 资源获取部分',
                '',
                '### Strm和刮削部分',
                '',
                '#### 周一：有氧运动 + 腿部肌肉训练',
                '',
                '## 出发',
                '',
                '## 出发'
            ].join('\n')
        );
        expect(html).toContain('id="%E8%A7%82%E5%BD%B1%E7%B3%BB%E7%BB%9F%E4%BB%8E%E7%A1%AC%E7%9B%98%E8%BD%AC%E4%B8%BA115%E7%BD%91%E7%9B%98"');
        expect(html).toContain('id="strm%E5%92%8C%E5%88%AE%E5%89%8A%E9%83%A8%E5%88%86"');
        expect(html).toContain('id="%E5%91%A8%E4%B8%80%EF%BC%9A%E6%9C%89%E6%B0%A7%E8%BF%90%E5%8A%A8-%E8%85%BF%E9%83%A8%E8%82%8C%E8%82%89%E8%AE%AD%E7%BB%83"');
        expect(html).toContain('id="%E5%87%BA%E5%8F%91"');
        expect(html).toContain('id="%E5%87%BA%E5%8F%91-1"');
    });

    it('保留已有 id，且不给代码块内的标题文字加 id', () => {
        const html = renderObsidianBody(['<h2 id="custom">已有</h2>', '', '## 普通', '', '```html', '<h3>代码里的标题</h3>', '```'].join('\n'));
        expect(html).toContain('<h2 id="custom">已有</h2>');
        expect(html).toContain('<h2 id="%E6%99%AE%E9%80%9A">普通</h2>');
        expect(html).not.toContain('id="%E4%BB%A3%E7%A0%81%E9%87%8C%E7%9A%84%E6%A0%87%E9%A2%98"');
    });

    it('tocGen 从带 id 的正文生成可用锚点，不再出现 href="#"', () => {
        const html = renderObsidianBody('## 第一节\n\n### 小节 A\n\n## 第二节');
        const toc = tocGen(html);
        expect(toc).toContain('href="#%E7%AC%AC%E4%B8%80%E8%8A%82"');
        expect(toc).toContain('href="#%E5%B0%8F%E8%8A%82-a"');
        expect(toc).not.toContain('href="#"');
    });
});

describe('BLOG_SOURCE 开关', () => {
    it('默认 ghost，支持 obsidian，其它值抛错', () => {
        expect(resolveBlogSource({})).toBe('ghost');
        expect(resolveBlogSource({ BLOG_SOURCE: 'GHOST' })).toBe('ghost');
        expect(resolveBlogSource({ BLOG_SOURCE: 'obsidian' })).toBe('obsidian');
        expect(() => resolveBlogSource({ BLOG_SOURCE: 'other' })).toThrow();
    });

    it('anchor 含空格或括号时做 URL 编码，不断链', () => {
        const html = renderObsidianBody('[[Target#a b)c|标签]]', {
            resolveWikiLink: () => ({ href: '/target/', title: 'Target' })
        });
        expect(html).toContain('class="link-internal"');
        expect(html).toContain('href="/target/#a%20b%29c"');
    });

    it('wikilink 输出统一带 link-internal，普通外链与图片链接不受影响', () => {
        const html = renderObsidianBody(['[[Target|站内]]', '', '[外链](https://example.com/a)', '', '![图](https://cdn.example/i.png)'].join('\n'), {
            resolveWikiLink: () => ({ href: '/target/', title: 'Target' })
        });
        expect(html).toContain('<a class="link-internal" href="/target/">站内</a>');
        expect(html).toContain('<a href="https://example.com/a">外链</a>');
        expect(html).not.toContain('link-external');
        expect(html).not.toContain('↗');
        expect(html).toContain('<img src="https://cdn.example/i.png" alt="图">');
    });
});

describe('sync-blog：Ghost 宽图与 callout 折叠', () => {
    it('![alt](url) <!-- wide --> 还原为 Ghost 宽图 figure，注释不残留', () => {
        const html = renderObsidianBody(
            [
                '普通图片：',
                '',
                '![普通](https://cdn.example/a.jpg)',
                '',
                '![宽图](https://cdn.example/b.jpg?x=1&y=2) <!-- wide -->',
                '',
                '<em>图注段落保持原样</em>'
            ].join('\n')
        );
        expect(html).toContain('<figure class="kg-card kg-image-card kg-width-wide"><img src="https://cdn.example/b.jpg?x=1&y=2" alt="宽图"></figure>');
        // 普通图片不应被包成宽图
        expect(html).toContain('<p><img src="https://cdn.example/a.jpg" alt="普通"></p>');
        expect(html.match(/kg-width-wide/g)).toHaveLength(1);
        expect(html).not.toContain('<!-- wide -->');
    });

    it('代码块中的 <!-- wide --> 文本不被当成宽图标记', () => {
        const html = renderObsidianBody(['```html', '![x](https://cdn.example/c.jpg) <!-- wide -->', '```'].join('\n'));
        expect(html).toContain('&lt;!-- wide --&gt;');
        expect(html).not.toContain('kg-width-wide');
    });

    it('callout 折叠：faq- 用 details 默认闭合，+ 默认展开，无标记仍是 div', () => {
        const closed = renderObsidianBody('> [!faq]- 折叠标题\n> 折叠正文');
        expect(closed).toContain('<details class="callout callout-question" data-callout="faq" data-fold="-">');
        expect(closed).toContain('<summary class="callout-title">折叠标题</summary>');
        expect(closed).not.toContain('<details open');
        expect(closed).toContain('</details>');

        const opened = renderObsidianBody('> [!note]+ 展开标题\n> 展开正文');
        expect(opened).toContain('<details class="callout callout-note" data-callout="note" data-fold="+" open>');

        const plain = renderObsidianBody('> [!warning] 普通标题\n> 普通正文');
        expect(plain).toContain('<div class="callout callout-warning" data-callout="warning">');
        expect(plain).not.toContain('<details');
    });
});

describe('sync-blog：callout 嵌套与 slug 边界', () => {
    it('嵌套 callout 的占位符互不覆盖，内外层正文都保留', () => {
        const md = [
            '> [!info] 外层',
            '> 外层第一段',
            '>',
            '> > [!faq]- 内层',
            '> > 内层正文',
            '>', 
            '> 外层结尾'
        ].join('\n');
        const html = renderObsidianBody(md);
        expect(html).toContain('外层');
        expect(html).toContain('外层第一段');
        expect(html).toContain('内层');
        expect(html).toContain('内层正文');
        expect(html).toContain('外层结尾');
        // 占位符绝不能漏到最终 HTML
        expect(html).not.toContain('__SC_');
        expect(html).not.toContain('CALLOUT');
    });

    it('slug 为 . / .. 或含控制字符直接报错', () => {
        for (const slug of ['.', '..', 'a\u0000b', 'a\u001fb']) {
            expect(() =>
                parseNoteFile(`---\nslug: ${JSON.stringify(slug)}\ntitle: T\n---\n正文`, { filePath: 'a.md' })
            ).toThrow(/slug/);
        }
        // 正常的点号 slug（含中间的点）不受影响
        const ok = parseNoteFile('---\nslug: a.b-c\ntitle: T\n---\n正文', { filePath: 'a.md' });
        expect(ok.post.slug).toBe('a.b-c');
    });
});
