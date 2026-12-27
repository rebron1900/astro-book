import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NowWatchingData } from '../../src/lib/brand-now-watching';
import { buildBrandWatchCard, updateBrandWatchAlsoListening, updateBrandWatchProgress } from '../../src/lib/client/brand-watch-card';

function makeData(partial: Partial<NowWatchingData> = {}): NowWatchingData {
    return {
        type: 'Episode',
        title: '现在就出发',
        episodeTitle: '森林大冒险',
        seriesTitle: '现在就出发',
        season: 1,
        episode: 2,
        positionSeconds: 600,
        durationSeconds: 4920,
        paused: false,
        coverUrl: '/emby-cover/42830.jpg',
        updatedAt: 1_000_000,
        hue: 210,
        ...partial
    };
}

function stubDom() {
    const { document, window } = parseHTML('<!doctype html><html><body></body></html>');
    vi.stubGlobal('document', document);
    return { document, window };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('正在看浮卡 DOM 构建与封面渐变兜底', () => {
    it('剧集卡片复用裁切壳，主标题/季集副标题/进度时间正确，结构签名字段齐全', () => {
        stubDom();
        const card = buildBrandWatchCard(makeData(), { arrowX: 120 }, 1_000_000);
        expect(card.className).toContain('brand-listen-card');
        expect(card.className).toContain('brand-watch-card');
        expect(card.querySelector('.bl-clip-path-d')).not.toBeNull();
        expect(card.querySelector('.bl-who')?.textContent).toContain('1900 此刻正在看');
        expect(card.querySelector('.bw-src-text')?.textContent).toBe('Emby');
        expect(card.querySelector('.bl-title')?.textContent).toBe('现在就出发');
        expect(card.querySelector('.bl-sub')?.textContent).toBe('S01E02 · 森林大冒险');
        expect(card.querySelector('.bl-time')?.textContent).toBe('10:00 / 1:22:00');
        expect(card.querySelector('.bw-poster')?.getAttribute('style')).toContain('--mc-size');
        expect(card.querySelector('.bw-also')?.hasAttribute('hidden')).toBe(true);

        const textOnly = card.textContent;
        expect(textOnly).not.toContain('api_key');
        expect(textOnly).not.toContain('http');
    });

    it('封面 404 触发 error 时海报 img 与模糊背景 img 都被移除，保留渐变兜底层', () => {
        const { window } = stubDom();
        const card = buildBrandWatchCard(makeData({ coverUrl: '/emby-cover/not-synced.jpg' }), undefined, 1_000_000) as unknown as HTMLElement;
        const posterImg = card.querySelector('.bw-poster img') as HTMLImageElement;
        const bgImg = card.querySelector('.bl-bg-img') as HTMLImageElement;
        expect(posterImg).toBeTruthy();
        expect(bgImg).toBeTruthy();

        posterImg.dispatchEvent(new window.Event('error'));
        bgImg.dispatchEvent(new window.Event('error'));
        expect(card.querySelector('.bw-poster img')).toBeNull();
        expect(card.querySelector('.bl-bg-img')).toBeNull();
        // 渐变与首字兜底层仍在
        expect(card.querySelector('.bw-poster')?.getAttribute('data-letter')).toBe('现');
        expect(card.querySelector('.bw-poster')?.getAttribute('style')).toContain('--c1');
        expect(card.querySelector('.bl-bg')).not.toBeNull();
    });

    it('暂停态样式与胶囊文案、原地进度补秒更新、也在听行动态显隐', () => {
        stubDom();
        const paused = makeData({ paused: true, positionSeconds: 120 });
        const card = buildBrandWatchCard(paused, { alsoListening: '绿光 · 孙燕姿' }, 1_000_000) as unknown as HTMLElement;
        expect(card.className).toContain('brand-watch-card--paused');
        expect(card.querySelector('.bw-src-text')?.textContent).toBe('已暂停');
        const also = card.querySelector('.bw-also') as HTMLElement;
        expect(also.hasAttribute('hidden')).toBe(false);
        expect(card.querySelector('.bw-also-text')?.textContent).toBe('也在听 绿光 · 孙燕姿');

        // 原地更新：同一 DOM 卡片不重建也能刷新进度文本
        updateBrandWatchProgress(card, paused, 1_000_000 + 50_000);
        expect(card.querySelector('.bl-time')?.textContent).toBe('2:00 / 1:22:00');

        updateBrandWatchAlsoListening(card, { title: '新曲', artist: '歌手' });
        expect(card.querySelector('.bw-also-text')?.textContent).toBe('也在听 新曲 · 歌手');
        updateBrandWatchAlsoListening(card, null);
        expect(also.hasAttribute('hidden')).toBe(true);
        expect(card.querySelector('.bw-also-text')?.textContent).toBe('');

        const noDur = buildBrandWatchCard(makeData({ durationSeconds: undefined, positionSeconds: 75 }), undefined, 1_000_000) as unknown as HTMLElement;
        expect((noDur.querySelector('.bl-bar') as HTMLElement).style.display).toBe('none');
        expect(noDur.querySelector('.bl-time')?.textContent).toBe('已看 1:15');
    });

    it('Brand.astro、_main.scss、_music-mini.scss 槽位与优先级规则接线完整', () => {
        const brand = readFileSync('src/components/ui/Brand.astro', 'utf8');
        const mainScss = readFileSync('src/styles/_main.scss', 'utf8');
        const miniScss = readFileSync('src/styles/blocks/_music-mini.scss', 'utf8');
        const watchTs = readFileSync('src/lib/client/brand-watch.ts', 'utf8');

        expect(brand).toContain('data-brand-watch');
        expect(brand).toContain('href="/timeline/media/"');
        expect(brand).toContain('brand-tv-svg');
        expect(brand).toContain('onPageLoad(initBrandWatch)');
        expect(watchTs).toContain("theme: 'brand-listen brand-watch'");
        expect(watchTs).toContain('brand-watching');

        expect(mainScss).toContain('html.brand-watching .book-brand .brand-badge .brand-listen');
        expect(mainScss).toContain('html.brand-watching .book-brand .brand-badge .brand-watch');
        expect(mainScss).toContain('prefers-reduced-motion: reduce');
        expect(miniScss).toContain('.bw-also[hidden]');
        expect(miniScss).toContain('.brand-watch-card .bw-poster.mc-cover');
    });
});
