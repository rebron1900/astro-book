/**
 * 时间线页交互入口：组合随记折叠、自适应媒体画廊、滚动渐入与无限翻页。
 * 由 List.astro 通过 `onPageLoad(initTimeline)` 挂载。
 */
import { prefersReducedMotion } from '../dom';
import initZoom from '../zoom';
import { createRevealObserver, initInfiniteScroll, setupReveal } from './infinite-scroll';
import { setupMemoText } from './memo-fold';
import { setupPhotoStacks } from './photo-stack';

export function initTimeline(): (() => void) | void {
    let activeCleanup: (() => void) | null = null;

    const list = document.querySelector<HTMLElement>('[data-timeline-list]');
    if (list && list.dataset.autoLoadReady !== 'true') {
        list.dataset.autoLoadReady = 'true';
        if (list.dataset.autoLoad !== 'false') {
            const reduceMotion = prefersReducedMotion();
            const revealObserver = createRevealObserver(reduceMotion);
            const itemCleanups: Array<() => void> = [];

            const onNewRows = (animate = true) => {
                setupMemoText(document, itemCleanups);
                setupPhotoStacks(document, reduceMotion, itemCleanups);
                setupReveal(document, revealObserver, animate);
                window.dispatchEvent(new CustomEvent('timeline:updated'));
            };

            const cleanupScroll = initInfiniteScroll(list, { onNewRows });
            activeCleanup = () => {
                cleanupScroll();
                revealObserver?.disconnect();
                itemCleanups.forEach((fn) => fn());
                itemCleanups.length = 0;
                activeCleanup = null;
            };
        }
    }

    const onTimelineUpdated = () => initZoom();
    window.addEventListener('timeline:updated', onTimelineUpdated);

    return () => {
        activeCleanup?.();
        window.removeEventListener('timeline:updated', onTimelineUpdated);
    };
}
