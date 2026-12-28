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

    it('封面 404 / 加载失败或缺失时保留 48×48 渐变首字占位，双背景层回退同尺寸 hue 渐变且轻模糊无二次磨砂', () => {
        const { window } = stubDom();
        const card = buildBrandStatusCard({ watch: makeData({ coverUrl: '/emby-cover/missing.jpg' }), listen: makeTrack({ cover: '' }) });
        const poster = card.querySelector('[data-bs-section="watch"] .bs-cover')!;
        const posterImg = poster.querySelector('img')!;
        expect(posterImg).toBeTruthy();
        posterImg.dispatchEvent(new window.Event('error'));
        expect(poster.querySelector('img')).toBeNull();
        expect(poster.getAttribute('data-letter')).toBe('现');
        expect(poster.getAttribute('style')).toMatch(/--mc-size:\s*48px/);

        const wBg = card.querySelector('[data-bg-layer="watch"]') as HTMLElement;
        const lBg = card.querySelector('[data-bg-layer="listen"]') as HTMLElement;
        expect(wBg.style.getPropertyValue('background-image')).toContain('/emby-cover/missing.jpg');
        expect(wBg.style.getPropertyValue('background-image')).toContain('linear-gradient');
        expect(lBg.style.getPropertyValue('background-image')).toContain('linear-gradient');
        expect(lBg.style.getPropertyValue('background-image')).not.toContain('url(');
    });

    it('双播双背景互补羽化衔接，单边停播存活层回归全幅且不重建背景层节点', () => {
        stubDom();
        const card = buildBrandStatusCard({ watch: makeData(), listen: makeTrack({ cover: 'https://img.example/cover.jpg' }) }, undefined, 1_000_000);
        const wBg = card.querySelector('[data-bg-layer="watch"]') as HTMLElement;
        const lBg = card.querySelector('[data-bg-layer="listen"]') as HTMLElement;

        // 默认观影在上：watch 层顶不透明底透明，listen 层顶透明底不透明（互补）
        expect(wBg.style.getPropertyValue('mask-image')).toContain('rgba(0,0,0,1) 0%');
        expect(wBg.style.getPropertyValue('mask-image')).toMatch(/rgba\(0,0,0,0\) 100%\)$/);
        expect(lBg.style.getPropertyValue('mask-image')).toContain('rgba(0,0,0,0) 0%');
        expect(lBg.style.getPropertyValue('mask-image')).toMatch(/rgba\(0,0,0,1\) 100%\)$/);
        expect(lBg.style.getPropertyValue('background-image')).toContain('https://img.example/cover.jpg');

        // 音乐停播：存活 watch 层回全幅（全 alpha=1），listen 层回全透明，DOM 引用不变
        updateBrandStatusCard(card, { watch: makeData(), listen: null });
        expect(card.querySelector('[data-bg-layer="watch"]')).toBe(wBg);
        expect(card.querySelector('[data-bg-layer="listen"]')).toBe(lBg);
        expect(wBg.style.getPropertyValue('mask-image')).not.toContain('rgba(0,0,0,0)');
        expect(lBg.style.getPropertyValue('mask-image')).not.toContain('rgba(0,0,0,1)');

        // 仅听恢复双播：watch 在上 listen 在下；再按 listen-first 顺序时上下角色随之交换
        updateBrandStatusCard(card, { watch: makeData(), listen: makeTrack({ cover: 'https://img.example/cover.jpg' }) });
        expect(wBg.style.getPropertyValue('mask-image')).toMatch(/rgba\(0,0,0,0\) 100%\)$/);
        updateBrandStatusCard(card, { watch: makeData(), listen: makeTrack({ cover: 'https://img.example/cover.jpg' }), order: 'listen-first' });
        expect(lBg.style.getPropertyValue('mask-image')).toContain('rgba(0,0,0,1) 0%');
        expect(wBg.style.getPropertyValue('mask-image')).toContain('rgba(0,0,0,0) 0%');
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
