import { readFileSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

const bookCss = compile('src/styles/book.scss', { style: 'expanded', quietDeps: true }).css;

describe('全站动效规范', () => {
    it('注入统一的时长与缓动 CSS 变量', () => {
        for (const token of [
            '--motion-instant:',
            '--motion-fast:',
            '--motion-base:',
            '--motion-slow:',
            '--motion-sheet:',
            '--motion-glide:',
            '--ease-out:',
            '--ease-smooth:',
            '--ease-sheet:',
            '--ease-spring:'
        ]) {
            expect(bookCss).toContain(token);
        }
    });

    it('首屏区块入场动画仅在非 SPA 换页时触发，避免与 View Transition 叠加闪烁', () => {
        expect(bookCss).toContain('html:not(.bk-spa) .book-page-sequence');
    });

    it('清理高开销常驻呼吸动画与全局样式中的 transition: all', () => {
        const customScss = readFileSync('src/styles/_custom.scss', 'utf8');
        const mainScss = readFileSync('src/styles/_main.scss', 'utf8');
        const shortcodesScss = readFileSync('src/styles/_shortcodes.scss', 'utf8');
        const albumsScss = readFileSync('src/styles/pages/albums.scss', 'utf8');

        expect(customScss).not.toContain('transition: all');
        expect(mainScss).not.toContain('transition: all');
        expect(shortcodesScss).not.toContain('transition: all');
        expect(albumsScss).not.toContain('transition: all');
        expect(customScss).not.toContain('@keyframes breathe');
        expect(customScss).not.toContain('animation: rainbow');
    });

    it('底栏滑块 JS 动画时长与 CSS view-transition-group 对齐', () => {
        const tabbarTs = readFileSync('src/lib/client/tabbar.ts', 'utf8');
        expect(tabbarTs).toContain('const GLIDE_DURATION = 300;');
    });

    it('scroll-reveal 使用独立 translate 属性，不抢占卡片 hover 的 transform', () => {
        const revealScss = readFileSync('src/styles/blocks/scroll-reveal.scss', 'utf8');
        expect(revealScss).toContain('translate: 0 8px');
        expect(revealScss).not.toContain('transform: translateY');
    });
});
