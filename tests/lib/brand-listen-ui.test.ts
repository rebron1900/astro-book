import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { updateBrandListenProgress } from '../../src/lib/client/music-player';
import { buildBrandStatusCard } from '../../src/lib/client/brand-status-card';
import type { MusicTipData } from '../../src/lib/client/music-player';

function stubDom() {
    const { document, window } = parseHTML('<!doctype html><html><body></body></html>');
    vi.stubGlobal('document', document);
    return { document, window };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('左上角听歌徽标与统一浮卡（5A v5 定稿）', () => {
    it('Brand.astro 使用 5A S 档方框、3 环涟漪、音符/播放/暂停图标与两点页码，空闲保留原版 BadgeCheck 且无旧跑马/TV', () => {
        const brand = readFileSync('src/components/ui/Brand.astro', 'utf8');
        const mainScss = readFileSync('src/styles/main/_shell-base.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_layout-search.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_drawer-responsive.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_brand-status.scss', 'utf8');

        expect(brand).toContain('<BadgeCheck class="book-icon brand-check" />');
        expect(brand).toContain('class="brand-ripples"');
        expect(brand).toContain('brand-note-ico');
        expect(brand).toContain('brand-play-ico');
        expect(brand).toContain('brand-pause-ico');
        expect(brand).toContain('brand-sheen');
        expect(brand).toContain('class="brand-pager"');
        expect(brand).toContain('onPageLoad(initBrandStatusTooltip)');
        expect(brand).not.toContain('brand-note-march');
        expect(brand).not.toContain('brand-tv-svg');

        // S 档 18×18 / 圆角 5px / 图标 11px / 框内裁切；外层槽位固定 24×20
        expect(mainScss).toContain('inline-size: 24px;');
        expect(mainScss).toContain('block-size: 20px;');
        expect(mainScss).toContain('width: 18px;');
        expect(mainScss).toContain('height: 18px;');
        expect(mainScss).toContain('border-radius: var(--b-radius);');
        expect(mainScss).toContain('overflow: hidden;');
        expect(mainScss).toContain('width: 11px;');
        expect(mainScss).toContain('height: 11px;');
        expect(mainScss).toContain('inline-size: 20px;');
        expect(mainScss).toContain('block-size: 20px;');

        // 3 环连续涟漪参数（框内裁切 scale(0.14)->scale(1.36)、2.1s、0/-0.7/-1.4s 延迟）
        expect(mainScss).toContain('animation: brandCenterRippleIn 2.1s cubic-bezier(0.18, 0.55, 0.35, 1) infinite;');
        expect(mainScss).toContain('animation-delay: -0.7s;');
        expect(mainScss).toContain('animation-delay: -1.4s;');
        expect(mainScss).toMatch(/transform: scale\(0\.14\);\s*opacity: 0\.86;/);
        expect(mainScss).toMatch(/transform: scale\(1\.36\);\s*opacity: 0;/);

        // 音符/播放/暂停/扫光/翻牌/页码参数
        expect(mainScss).toContain('animation: brandNoteWiggle 1.15s ease-in-out infinite;');
        expect(mainScss).toContain('animation: brandPlayBeat 1.45s ease-in-out infinite;');
        expect(mainScss).toContain('animation: brandPauseBreath 2s ease-in-out infinite;');
        expect(mainScss).toContain('animation: brandSheenFast 2.4s ease-in-out infinite;');
        expect(mainScss).toContain('brandSpringFlipA 3.6s cubic-bezier(0.34, 1.38, 0.64, 1) infinite');
        expect(mainScss).toContain('brandSpringFlipB 3.6s cubic-bezier(0.34, 1.38, 0.64, 1) infinite');
        expect(mainScss).toContain('gap: 2.5px;');
        expect(mainScss).toContain('width: 2.6px;');
        expect(mainScss).toContain('height: 2.6px;');

        // 状态优先级与降级
        expect(mainScss).toContain('html.brand-listening:not(.brand-watching)');
        expect(mainScss).toContain('html.brand-watching:not(.brand-listening)');
        expect(mainScss).toContain('html.brand-watch-paused:not(.brand-listening)');
        expect(mainScss).toContain('html.brand-listening.brand-watching');
        expect(mainScss).toContain('prefers-reduced-motion: reduce');
        expect(mainScss).toContain('transform: scale(1.22);');
        expect(mainScss).toContain('opacity: 0.35;');
        expect(mainScss).not.toContain('brand-note-march-left');
        expect(mainScss).not.toContain('brand-tv-eq');
    });

    it('统一浮卡走同一个带箭头 SVG 裁切磨砂壳，且 _music-mini.scss 锁死 48×48 封面与相邻分隔线', () => {
        const scss = readFileSync('src/styles/blocks/music-mini/_cover-shell.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/music-mini/_listen-card.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/music-mini/_states-responsive.scss', 'utf8');
        const tooltipTs = readFileSync('src/lib/client/brand-status-tooltip.ts', 'utf8');
        const cardTs = readFileSync('src/lib/client/brand-status-card.ts', 'utf8');

        expect(tooltipTs).toContain("theme: 'brand-listen brand-status'");
        expect(tooltipTs).toContain('arrow: false');
        expect(tooltipTs).toContain('alignOffset');
        expect(tooltipTs).toContain('[data-brand-badge]');

        expect(scss).toContain(".tippy-box[data-theme~='brand-listen']");
        expect(scss).not.toContain('.tippy-arrow::before');
        expect(scss).toContain('.bl-clipped');
        expect(scss).toContain('filter: var(--bl-shadow)');
        expect(scss).toContain('filter: blur(10px) saturate(1.35)');
        expect(scss).not.toContain('backdrop-filter: blur(6px)');
        expect(scss).toContain('.bl-bg-layer');
        expect(cardTs).toContain('createBrandListenShell');
        expect(cardTs).toContain('updateBrandListenShape');
        expect(scss).toContain('.bs-sec + .bs-sec');
        expect(scss).toContain('border-block-start: 1px solid');
        expect(scss).toContain('.bs-cover.mc-cover');
        expect(scss).toContain('inline-size: 48px;');
        expect(scss).toContain('block-size: 48px;');
        expect(scss).toContain('object-fit: cover;');
        expect(scss).toContain('object-position: center;');
        expect(scss).toContain('html.onojyun .brand-status-card');
        expect(scss).not.toContain('.bw-also');
        expect(scss).not.toContain('inline-size: 66px');
    });

    it('updateBrandListenProgress 在独立音乐段内原地更新进度与时间', () => {
        stubDom();
        const track: MusicTipData = {
            title: '绿光',
            artist: '孙燕姿',
            album: '风筝',
            duration: 191,
            plays: 1,
            time: '',
            src: 'Navidrome',
            cover: 'https://example.com/cover.jpg',
            hue: 162,
            now: true,
            elapsed: 84
        };
        const card = buildBrandStatusCard({ listen: track }) as unknown as HTMLElement;
        const listenSec = card.querySelector<HTMLElement>('[data-bs-section="listen"]')!;
        expect(listenSec.querySelector('.bl-title')?.textContent).toBe('绿光');
        expect(listenSec.querySelector('.bl-sub')?.textContent).toBe('孙燕姿 · 风筝');
        expect(listenSec.querySelector('.bl-bar-fill')?.getAttribute('style')).toContain('44%');
        expect(listenSec.querySelector('.bl-time')?.textContent).toBe('1:24 / 3:11');

        updateBrandListenProgress(listenSec, 120, 191);
        expect(listenSec.querySelector('.bl-bar-fill')?.getAttribute('style')).toContain('63%');
        expect(listenSec.querySelector('.bl-time')?.textContent).toBe('2:00 / 3:11');
    });
});
