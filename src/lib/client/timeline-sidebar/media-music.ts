import { clamp } from '../../utils/format';
import type { ScopedTippyPool } from '../tippy';
import { attachScopedTips, bindTabGroup } from './shared';

/** 运动 / 观影 / 音乐侧栏：Tippy 提示、24h 观影时段频谱读数及看片喜好 / 常听排行切页。 */
export function initMediaMusicSidebar(pool: ScopedTippyPool, signal: AbortSignal): void {
    // 运动页：近 12 个月柱状图 hover / focus 立即显示月份、里程与次数
    attachScopedTips(pool, '[data-strava-tip]', {
        theme: 'auto',
        placement: 'top',
        delay: [0, 0],
        appendTo: () => document.body,
        content: (ref: Element) => (ref as HTMLElement).dataset.stravaTip ?? ''
    });

    // 观影页：总览 / 榜单 / 时段 Tippy 提示
    attachScopedTips(pool, '[data-media-tip]', {
        theme: 'auto',
        placement: 'top',
        maxWidth: 260,
        appendTo: () => document.body,
        content: (ref: Element) => (ref as HTMLElement).dataset.mediaTip ?? ''
    });

    // 观影页：24 小时观影时段频谱（滑动实时读数）
    document.querySelectorAll<HTMLElement>('[data-media-wave]').forEach((section) => {
        const barsWrap = section.querySelector<HTMLElement>('[data-wave-bars]');
        const cols = Array.from(section.querySelectorAll<HTMLElement>('[data-wave-hour]'));
        const readoutEl = section.querySelector<HTMLElement>('[data-wave-readout]');
        if (!barsWrap || !cols.length || !readoutEl) return;

        const clearActive = () => {
            cols.forEach((c) => c.classList.remove('is-hover'));
            readoutEl.textContent = '';
            readoutEl.hidden = true;
        };

        const scrubWave = (clientX: number) => {
            const rect = barsWrap.getBoundingClientRect();
            if (!rect.width) return;
            const ratio = clamp((clientX - rect.left) / rect.width, 0, 0.999);
            const idx = Math.floor(ratio * cols.length);
            const col = cols[idx];
            if (!col) return;
            cols.forEach((c, i) => c.classList.toggle('is-hover', i === idx));
            const hour = col.dataset.waveHour ?? '';
            const count = Number(col.dataset.waveCount ?? '0');
            readoutEl.textContent = `${hour} · ${count} 次`;
            readoutEl.hidden = false;
        };

        barsWrap.addEventListener('pointermove', (e) => scrubWave(e.clientX), { signal });
        barsWrap.addEventListener('pointerdown', (e) => scrubWave(e.clientX), { signal });
        barsWrap.addEventListener('pointerleave', clearActive, { signal });
    });

    // 观影页：看片喜好视角切换（题材 / 画像 / 年度）
    document.querySelectorAll<HTMLElement>('[data-media-prefs]').forEach((section) => {
        bindTabGroup(
            section,
            {
                tabListSelector: '[data-media-pref-tabs]',
                tabSelector: '[data-pref-tab]',
                getTabKey: (btn) => btn.dataset.prefTab
            },
            signal
        );
    });

    // 音乐页：24h 节律 / 时段占比 Tippy 提示
    attachScopedTips(pool, '[data-music-side-tip]', {
        theme: 'auto',
        placement: 'top',
        delay: [0, 0],
        appendTo: () => document.body,
        content: (ref: Element) => (ref as HTMLElement).dataset.musicSideTip ?? ''
    });

    // 音乐页：常听排行切换（艺人 / 单曲 / 曲风）
    document.querySelectorAll<HTMLElement>('[data-music-prefs]').forEach((section) => {
        bindTabGroup(
            section,
            {
                tabListSelector: '[data-music-tabs]',
                tabSelector: '[data-music-tab]',
                getTabKey: (btn) => btn.dataset.musicTab
            },
            signal
        );
    });
}
