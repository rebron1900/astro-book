import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };

describe('P2 依赖卸载与 Ghost 卡片样式拆分契约', () => {
    it('htmx.org / node-html-parser / @ts-ghost/content-api 已从依赖与锁文件移除', () => {
        for (const name of ['htmx.org', 'node-html-parser', '@ts-ghost/content-api']) {
            expect(pkg.dependencies[name]).toBeUndefined();
            expect(pkg.devDependencies[name]).toBeUndefined();
        }
        const lock = readFileSync('yarn.lock', 'utf8');
        expect(lock).not.toMatch(/htmx\.org@/);
        expect(lock).not.toMatch(/node-html-parser@/);
        expect(lock).not.toMatch(/@ts-ghost\/content-api@/);
        expect(existsSync('src/lib/client/htmx-pages.ts')).toBe(false);
        expect(existsSync('node_modules/htmx.org')).toBe(false);
        expect(existsSync('node_modules/@ts-ghost/content-api')).toBe(false);
    });

    it('客户端源码无 htmx 运行时或 htmx-pages 动态导入', () => {
        const head = readFileSync('src/components/islands/Head.astro', 'utf8');
        expect(head).not.toContain('htmx-pages');
        const scroll = readFileSync('src/lib/client/scroll-reveal.ts', 'utf8');
        expect(scroll).not.toContain('htmx:afterSwap');
        expect(scroll).toContain('CONTENT_APPENDED_EVENT');
        const nowPage = readFileSync('src/pages/now/[...page].astro', 'utf8');
        expect(nowPage).not.toContain('hx-get');
        expect(nowPage).not.toContain('hx-trigger');
        expect(nowPage).toContain('data-next-url');
        expect(nowPage).toContain('initNowInfinite');
    });

    it('ghost.css 只保留全站极小子集，卡片样式由 ContentMarkup 与 golink 按需引入且不丢类', () => {
        const base = readFileSync('src/styles/plugins/ghost.css', 'utf8');
        const cards = readFileSync('src/styles/plugins/ghost-cards.css', 'utf8');
        expect(Buffer.byteLength(base)).toBeLessThan(1024);
        // 拆分后两份合计字节与原 ghost.css（49,708B）基本对齐，确认拆分未大面积丢规则
        expect(Buffer.byteLength(base) + Buffer.byteLength(cards)).toBeGreaterThan(49_300);
        expect(Buffer.byteLength(base) + Buffer.byteLength(cards)).toBeLessThan(50_200);

        expect(base).toContain('.kg-card {');
        expect(base).toContain('.kg-card figcaption');
        expect(base).not.toContain('.kg-bookmark-card');
        expect(base).not.toContain('.kg-audio-card');
        expect(base + cards).toContain('.kg-code-card');

        for (const selector of [
            '.kg-image-card',
            '.kg-gallery-card',
            '.kg-gallery-row',
            '.kg-bookmark-card',
            '.kg-callout-card',
            '.kg-callout-card-blue',
            '.kg-callout-card-red',
            '.kg-code-card',
            '.kg-audio-card',
            '.kg-video-card',
            '.kg-toggle-card',
            '.kg-file-card',
            '.kg-product-card',
            '.kg-header-card',
            '.kg-button-card'
        ]) {
            expect(cards, selector).toContain(selector);
        }

        expect(readFileSync('src/components/blog/ContentMarkup.astro', 'utf8')).toContain('ghost-cards.css');
        expect(readFileSync('src/pages/golink.astro', 'utf8')).toContain('ghost-cards.css');
        expect(readFileSync('src/styles/book.scss', 'utf8')).not.toContain('ghost-cards');
    });
});
