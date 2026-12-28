import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NowWatchingData } from '../../src/lib/brand-now-watching';
import type { MusicTipData } from '../../src/lib/client/music-player';
import { buildBrandStatusCard, updateBrandStatusCard, updateBrandStatusCardProgress } from '../../src/lib/client/brand-status-card';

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

function makeTrack(partial: Partial<MusicTipData> = {}): MusicTipData {
    return {
        title: '晴天',
        artist: '周杰伦',
        album: '叶惠美',
        duration: 269,
        plays: 1,
        time: '',
        src: 'ListenBrainz',
        cover: 'https://example.com/cover.jpg',
        hue: 162,
        now: true,
        elapsed: 164,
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

describe('左上角 Hover 单气泡双段式卡片', () => {
    it('默认观影在上、音乐在下，共用一个 SVG 箭头裁切壳与细线相邻分隔，封面严格 48px，取消 .bw-also', () => {
        stubDom();
        const card = buildBrandStatusCard({ watch: makeData(), listen: makeTrack(), listenElapsed: 164 }, { arrowX: 120 }, 1_000_000);
        expect(card.className).toContain('brand-listen-card');
        expect(card.className).toContain('brand-status-card--both');
        expect(card.querySelectorAll('.bl-clipped')).toHaveLength(1);
        expect(card.querySelector('.bl-clip-path-d')).not.toBeNull();
        expect(card.querySelector('.bs-head-text')?.textContent).toBe('1900 此刻正在看 & 听');
        expect(card.querySelector('.bs-count')?.textContent).toBe('2 项进行中');

        const secs = Array.from(card.querySelectorAll('.bs-sections > .bs-sec'));
        expect(secs.map((s) => s.getAttribute('data-bs-section'))).toEqual(['watch', 'listen']);
        const watchSec = secs[0] as HTMLElement;
        const listenSec = secs[1] as HTMLElement;
        expect(watchSec.querySelector('.bs-kind-text')?.textContent).toBe('观影');
        expect(watchSec.querySelector('.bs-chip-text')?.textContent).toBe('Emby');
        expect(watchSec.querySelector('.bl-title')?.textContent).toBe('现在就出发');
        expect(watchSec.querySelector('.bl-sub')?.textContent).toBe('S01E02 · 森林大冒险');
        expect(watchSec.querySelector('.bl-time')?.textContent).toBe('10:00 / 1:22:00');

        expect(listenSec.querySelector('.bs-kind-text')?.textContent).toBe('音乐');
        expect(listenSec.querySelector('.bs-chip-text')?.textContent).toBe('ListenBrainz');
        expect(listenSec.querySelector('.bl-title')?.textContent).toBe('晴天');
        expect(listenSec.querySelector('.bl-sub')?.textContent).toBe('周杰伦 · 叶惠美');
        expect(listenSec.querySelector('.bl-time')?.textContent).toBe('2:44 / 4:29');

        const covers = card.querySelectorAll('.bs-cover');
        expect(covers).toHaveLength(2);
        covers.forEach((c) => expect(c.getAttribute('style')).toMatch(/--mc-size:\s*48px/));
        expect(card.querySelector('.bw-also')).toBeNull();
        expect(card.textContent).not.toContain('也在听');
    });

    it('封面 404 / 加载失败时移除 img 并保留 48×48 渐变首字兜底节点与模糊背景壳', () => {
        const { window } = stubDom();
        const card = buildBrandStatusCard({ watch: makeData({ coverUrl: '/emby-cover/missing.jpg' }), listen: makeTrack({ cover: '' }) });
        const poster = card.querySelector('[data-bs-section="watch"] .bs-cover')!;
        const posterImg = poster.querySelector('img')!;
        expect(posterImg).toBeTruthy();
        posterImg.dispatchEvent(new window.Event('error'));
        expect(poster.querySelector('img')).toBeNull();
        expect(poster.getAttribute('data-letter')).toBe('现');
        expect(poster.getAttribute('style')).toMatch(/--mc-size:\s*48px/);

        const bg = card.querySelector('.bl-bg')!;
        const bgImg = bg.querySelector('img')!;
        bgImg.dispatchEvent(new window.Event('error'));
        expect(bg.querySelector('img')).toBeNull();
        expect(bg).not.toBeNull();
    });

    it('单边停播原地移除对应段：存活段 DOM 与封面引用不变、只剩一段、无残留文案；全部停播清空段并出空态', () => {
        stubDom();
        const card = buildBrandStatusCard({ watch: makeData(), listen: makeTrack(), listenElapsed: 10 }, undefined, 1_000_000);
        const watchSec = card.querySelector('[data-bs-section="watch"]')!;

        // 听歌停播：只移除音乐段，观影段 DOM 完全不动
        updateBrandStatusCard(card, { watch: makeData(), listen: null }, 1_001_000);
        expect(card.querySelector('[data-bs-section="listen"]')).toBeNull();
        expect(card.querySelector('[data-bs-section="watch"]')).toBe(watchSec);
        expect(card.querySelectorAll('.bs-sec')).toHaveLength(1);
        expect(card.classList.contains('brand-status-card--single')).toBe(true);
        expect(card.classList.contains('brand-status-card--both')).toBe(false);
        expect(card.querySelector('.bs-head-text')?.textContent).toBe('1900 此刻正在看');
        expect(card.textContent).not.toContain('晴天');
        expect(card.querySelector('.bs-count')?.textContent).toBe('1 项进行中');

        // 音乐恢复，随后观影停播：音乐段引用也不被重建，且观影旧标题不残留
        updateBrandStatusCard(card, { watch: makeData(), listen: makeTrack({ title: '新曲' }) }, 1_002_000);
        const newListenSec = card.querySelector('[data-bs-section="listen"]')!;
        expect(newListenSec.textContent).toContain('新曲');
        const newListenCover = newListenSec.querySelector('.bs-cover')!;
        updateBrandStatusCard(card, { watch: null, listen: makeTrack({ title: '新曲' }) }, 1_003_000);
        expect(card.querySelector('[data-bs-section="watch"]')).toBeNull();
        expect(card.querySelector('[data-bs-section="listen"]')).toBe(newListenSec);
        expect(card.querySelector('[data-bs-section="listen"] .bs-cover')).toBe(newListenCover);
        expect(card.textContent).not.toContain('现在就出发');
        expect(card.textContent).toContain('新曲');

        // 全部停播：无小节，显示静态空态
        updateBrandStatusCard(card, { watch: null, listen: null }, 1_004_000);
        expect(card.querySelectorAll('.bs-sec')).toHaveLength(0);
        expect(card.querySelector('.bs-empty')?.textContent).toContain('当前没有正在听或看的内容');
    });

    it('双播且观影暂停时：徽标/卡片保留双播分段，观影段明确标注已暂停且进度不补秒；原地进度更新不重绘封面', () => {
        stubDom();
        const pausedWatch = makeData({ paused: true, positionSeconds: 120 });
        const card = buildBrandStatusCard({ watch: pausedWatch, listen: makeTrack(), listenElapsed: 50 }, undefined, 1_000_000);
        expect(card.querySelectorAll('.bs-sec')).toHaveLength(2);
        expect(card.dataset.watchPaused).toBe('true');
        const watchSec = card.querySelector('[data-bs-section="watch"]') as HTMLElement;
        expect(watchSec.classList.contains('bs-sec-watch--paused')).toBe(true);
        expect(watchSec.querySelector('.bs-kind-text')?.textContent).toBe('观影已暂停');
        expect(watchSec.querySelector('.bs-chip-text')?.textContent).toBe('已暂停');
        expect(watchSec.querySelector('.bl-time')?.textContent).toBe('2:00 / 1:22:00');

        const posterBefore = watchSec.querySelector('.bw-poster');
        updateBrandStatusCardProgress(card, { watch: pausedWatch, listen: makeTrack(), listenElapsed: 115 }, 1_000_000 + 60_000);
        // 暂停观影时间不推进，音乐进度推进
        expect(watchSec.querySelector('.bl-time')?.textContent).toBe('2:00 / 1:22:00');
        expect(card.querySelector('[data-bs-section="listen"] .bl-time')?.textContent).toBe('1:55 / 4:29');
        expect(watchSec.querySelector('.bw-poster')).toBe(posterBefore);

        const noDur = buildBrandStatusCard({ watch: makeData({ durationSeconds: undefined, positionSeconds: 75 }), listen: null }, undefined, 1_000_000);
        expect((noDur.querySelector('.bl-bar') as HTMLElement).style.display).toBe('none');
        expect(noDur.querySelector('.bl-time')?.textContent).toBe('已看 1:15');
    });

    it('支持音乐在上顺序参数，以及 Brand.astro / BaseLayout 暂停预读接线', () => {
        stubDom();
        const card = buildBrandStatusCard({ watch: makeData(), listen: makeTrack() }, { order: 'listen-first' });
        const keys = Array.from(card.querySelectorAll('.bs-sections > .bs-sec')).map((s) => s.getAttribute('data-bs-section'));
        expect(keys).toEqual(['listen', 'watch']);

        const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
        expect(layout).toContain("classList.add('brand-watch-paused')");
    });
});
