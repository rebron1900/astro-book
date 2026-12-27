import { onPageLoad } from '../mount';
import { createScopedTippyPool } from '../tippy';
import { initHealthSidebar } from './health-vitals';
import { initMediaMusicSidebar } from './media-music';
import { initOnThisDay } from './on-this-day';
import { initReadingSidebar } from './reading-tabs';
import { initMemoWormhole } from './wormhole';

let registered = false;

/** 单次页面挂载：注册各频道侧栏交互与独立 Tippy 池，返回切页销毁清理函数。 */
export function mountTimelineSidebar(): () => void {
    const controller = new AbortController();
    const { signal } = controller;
    const tippyPool = createScopedTippyPool();

    initOnThisDay();
    const cleanupWormhole = initMemoWormhole(signal);
    const cleanupReading = initReadingSidebar(tippyPool, signal);
    initHealthSidebar(tippyPool, signal);
    initMediaMusicSidebar(tippyPool, signal);

    return () => {
        controller.abort();
        cleanupWormhole();
        cleanupReading();
        tippyPool.destroy();
    };
}

/** 通过 `onPageLoad` 幂等挂载时间线侧栏交互（随 ClientRouter 切页自动清理与重绑）。 */
export function initTimelineSidebar(): void {
    if (registered) return;
    registered = true;
    onPageLoad(mountTimelineSidebar);
}
