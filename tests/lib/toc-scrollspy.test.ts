import { compile } from 'sass';
import { describe, expect, it } from 'vitest';
import { computeCurrentIdFromPositions, isAnchorLanding } from '../../src/lib/client/toc';

describe('TOC 点击滚动锁定与高亮计算', () => {
    const items = [
        { id: 'intro', docTop: 180 },
        { id: 'h2', docTop: 324 },
        { id: 'h3-near', docTop: 376 },
        { id: 'next', docTop: 900 }
    ];

    it('手动滚动高亮规则保持不变：首屏回退首项、80px 提前量、触底锁定末项', () => {
        expect(computeCurrentIdFromPositions(items, 0, 900, 5000)).toBe('intro');
        expect(computeCurrentIdFromPositions(items, 250, 900, 5000)).toBe('h2');
        expect(computeCurrentIdFromPositions(items, 295, 900, 5000)).toBe('h3-near');
        // maxScroll = 4100，触底强制末项
        expect(computeCurrentIdFromPositions(items, 4099, 900, 5000)).toBe('next');
        expect(computeCurrentIdFromPositions([], 0, 900, 5000)).toBeNull();
    });

    it('点击落点判定：目标在视口顶部或触底截断可视区内时保持点击项，滚离后交还滚动高亮', () => {
        // 点击 h2（top≈0），即使紧邻的 h3-near 距顶 52px 落在 80px 提前量内，也不被抢走
        expect(isAnchorLanding(0, 324, 4100)).toBe(true);
        expect(isAnchorLanding(-3, 324, 4100)).toBe(true);
        expect(isAnchorLanding(23, 324, 4100)).toBe(true);

        // 目标被滚过或仍在半空（例如用户主动滚轮打断），则不保持点击项
        expect(isAnchorLanding(-60, 324, 4100)).toBe(false);
        expect(isAnchorLanding(180, 324, 4100)).toBe(false);

        // 页面触底导致目标只能停在 top=180，仍算落点达成
        expect(isAnchorLanding(180, 4100, 4100)).toBe(true);
        expect(isAnchorLanding(260, 4100, 4100)).toBe(false);
    });

    it('游标逐帧跟随期间有禁用自身过渡的样式钩子，避免 CSS transition 二次追赶', () => {
        const css = compile('src/styles/blocks/_article-toc.scss', { style: 'expanded', quietDeps: true }).css;
        expect(css).toMatch(/\.toc-cat-thumb\.is-tracking\s*\{[^}]*transition:\s*none/);
        expect(css).toContain('.toc-cat-thumb.is-ready');
    });
});
