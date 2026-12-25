import { beforeAll, describe, expect, it } from 'vitest';
import { DOMParser } from 'linkedom';
import {
    POPOVER_TARGET_SELECTOR,
    extractCardData,
    popoverTargetUrl
} from '../../src/lib/client/garden-popover';

beforeAll(() => {
    // garden-popover 在浏览器里用全局 DOMParser 解析抓回的目标页 HTML
    (globalThis as any).DOMParser = DOMParser;
});

const BASE = 'https://example.com/post/';

describe('garden-popover：目标识别', () => {
    it('同源的花园目标与博客文章目标都识别，外链和 mailto 返回 null', () => {
        expect(popoverTargetUrl('/garden/22-Knowledge/note/', BASE)).toBe('https://example.com/garden/22-Knowledge/note/');
        expect(popoverTargetUrl('/hello-world/', BASE)).toBe('https://example.com/hello-world/');
        // click 触发时链接可能带 hash，抓取目标要把 hash 去掉
        expect(popoverTargetUrl('/hello-world/#section', BASE)).toBe('https://example.com/hello-world/');
        expect(popoverTargetUrl('https://other.example/a', BASE)).toBeNull();
        expect(popoverTargetUrl('mailto:a@example.com', BASE)).toBeNull();
    });

    it('委托目标只命中正文里的站内链，不误伤外链和正文外的链接', () => {
        const doc = new DOMParser().parseFromString(
            [
                '<html><body>',
                '<article class="book-article">',
                '<a id="wiki" class="link-internal" href="/hello-world/">站内</a>',
                '<a id="garden" href="/garden/note/">花园</a>',
                '<a id="external" class="link-external" href="https://other.example/">外链</a>',
                '</article>',
                '<a id="outside" class="link-internal" href="/outside/">正文外</a>',
                '</body></html>'
            ].join(''),
            'text/html'
        );
        const ids = [...doc.querySelectorAll(POPOVER_TARGET_SELECTOR)].map((node: any) => node.getAttribute('id'));
        expect(ids).toEqual(['wiki', 'garden']);
    });
});

describe('garden-popover：正文提取', () => {
    it('花园目标：取花园正文与 meta，保留标题，去掉脚本并绝对化相对地址', () => {
        const html = [
            '<html><head><title>花园笔记 | Site</title></head><body>',
            '<article class="markdown book-article garden-note">',
            '<h1 class="book-title page-title">花园笔记</h1>',
            '<div class="garden-note-body">',
            '<h1>花园笔记</h1>',
            '<p>正文 <a href="/other/">链接</a><img src="img/a.png" id="dup">',
            '<script>window.bad = 1</script></p>',
            '</div>',
            '<p class="garden-note-meta"><span>22-Knowledge</span> <span>#tag</span></p>',
            '</article></body></html>'
        ].join('');
        const data = extractCardData(html, 'https://example.com/garden/22-Knowledge/note/', BASE);
        expect(data).toBeTruthy();
        expect(data!.title).toBe('花园笔记');
        expect(data!.meta).toBe('22-Knowledge #tag');
        expect(data!.html).toContain('正文');
        expect(data!.html).toContain('href="https://example.com/other/"');
        expect(data!.html).toContain('src="https://example.com/garden/22-Knowledge/note/img/a.png"');
        expect(data!.html).not.toContain('<script');
        expect(data!.html).not.toContain('id=');
        // 正文第一行与标题重复的 H1 被去掉
        expect(data!.html).not.toContain('<h1>花园笔记</h1>');
    });

    it('博客目标：取 .book-article 正文与标题，去掉脚本与重复 id', () => {
        const html = [
            '<html><head><title>博客标题 | Site</title></head><body>',
            '<article class="markdown book-article">',
            '<h1 class="book-title page-title">博客标题</h1>',
            '<div class="book-post-meta">2026-12-25</div>',
            '<p id="dup">正文 <a class="link-internal" href="/garden/note/">笔记</a></p>',
            '<script>window.bad = 1</script>',
            '</article></body></html>'
        ].join('');
        const data = extractCardData(html, 'https://example.com/blog-post/', BASE);
        expect(data).toBeTruthy();
        expect(data!.title).toBe('博客标题');
        expect(data!.html).toContain('正文');
        expect(data!.html).toContain('href="https://example.com/garden/note/"');
        expect(data!.html).not.toContain('<script');
        expect(data!.html).not.toContain('id=');
        expect(data!.html).not.toContain('<h1 class="book-title page-title">博客标题</h1>');
    });

    it('meta 的多个 flex 子块之间补空格，避免日期与时长粘在一起', () => {
        const html = [
            '<html><body><article class="markdown book-article garden-note">',
            '<h1 class="book-title page-title">笔记</h1>',
            '<p>正文</p>',
            '<p class="garden-note-meta"><span>2017-08-30</span><span>📖 4 min</span><span>#流水账</span></p>',
            '</article></body></html>'
        ].join('');
        const data = extractCardData(html, 'https://example.com/garden/note/', BASE);
        expect(data!.meta).toBe('2017-08-30 📖 4 min #流水账');
    });

    it('非文章页（没有 .book-article）返回 null，不会弹出空预览卡', () => {
        const html = '<html><head><title>列表 | Site</title></head><body><main><h1>文章列表</h1><a class="link-internal" href="/a/">A</a></main></body></html>';
        expect(extractCardData(html, 'https://example.com/archive/', BASE)).toBeNull();
    });
});
