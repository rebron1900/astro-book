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

    it('底栏滑块：无 VT 时走 GLIDE_DURATION 位移补间，有 VT 时只留 200ms 落地脉冲', () => {
        const tabbarTs = readFileSync('src/lib/client/tabbar.ts', 'utf8');
        // 位移补间只在没有原生 View Transitions 的环境里跑，时长跟 CSS 的 --motion-glide 对齐
        expect(tabbarTs).toContain('const GLIDE_DURATION = 300;');
        // 有 VT 时位置已一步到位，拉伸只是落地回弹，不能再用 300ms
        expect(tabbarTs).toContain("duration: instant ? 200 : GLIDE_DURATION");
        // 一步到位只在「会被拍成快照」的环境里启用，否则等于拆掉顺滑手感
        expect(tabbarTs).toContain('const instant = moving && barIsSnapshotted();');
    });

    it('scroll-reveal 使用独立 translate 属性，不抢占卡片 hover 的 transform', () => {
        const revealScss = readFileSync('src/styles/blocks/scroll-reveal.scss', 'utf8');
        expect(revealScss).toContain('translate: 0 8px');
        expect(revealScss).not.toContain('transform: translateY');
    });
});
