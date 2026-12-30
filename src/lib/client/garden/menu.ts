/**
 * 花园左栏目录树交互：
 * - 持久化目录展开/折叠状态（`localStorage['garden:explorer']`）；
 * - 换页前后保存与恢复目录树滚动位置（`sessionStorage['garden:explorer-scroll']`）；
 * - 桌面滚动区上下边缘渐隐指示。
 *
 * 由 GardenMenu.astro 通过 `onPageLoad(initGardenMenu)` 挂载，导航前自动清理监听与观察器。
 */
import { menuScrollFadeState, type MenuScrollFadeState } from '../menu-scroll-fade';

const STORAGE_KEY = 'garden:explorer';
const SCROLL_KEY = 'garden:explorer-scroll';
/** 当前项离滚动区边缘留一点空隙，避免正好贴着上下渐隐 */
const SCROLL_PAD = 12;

type SavedState = Record<string, boolean>;

const readScrollTop = (): number | null => {
    try {
        const raw = sessionStorage.getItem(SCROLL_KEY);
        if (raw === null) return null;
        const value = Number(raw);
        return Number.isFinite(value) ? value : null;
    } catch {
        return null;
    }
};

const saveScrollTop = (top: number): void => {
    try {
        sessionStorage.setItem(SCROLL_KEY, String(Math.round(top)));
    } catch {
        // 隐私模式下无法持久化，退化成仅本次页面内恢复
    }
};

/**
 * 目录树真正滚动的盒子。桌面是滚动容器自身（固定表头 + 树滚动）；窄屏抽屉里
 * 树自身 overflow-y: visible、整栏一起滚，目标指向 .book-menu-content。
 * 按布局 overflowY 判断而非瞬时 scrollHeight，避免桌面首屏目录收起放得下、
 * 后续展开撑高后仍把整栏当成滚动容器，导致渐隐和位置记录失效。
 */
const isTreeSelfScroller = (el: HTMLElement): boolean => getComputedStyle(el).overflowY !== 'visible';

const scrollBoxOf = (el: HTMLElement): HTMLElement => {
    const menu = el.closest<HTMLElement>('.book-menu-content');
    return menu && !isTreeSelfScroller(el) ? menu : el;
};

/** 桌面目录树边缘渐隐状态：窄屏树不单独滚动（overflowY: visible）时不开渐隐。 */
export function gardenTreeFadeState(overflowY: string, scrollTop: number, clientHeight: number, scrollHeight: number): MenuScrollFadeState {
    return overflowY === 'visible'
        ? { fadedTop: false, fadedBottom: false }
        : menuScrollFadeState(scrollTop, clientHeight, scrollHeight);
}

/**
 * 换页后恢复目录树的滚动位置。
 * 有上次记录就精确还原，保留用户浏览目录的位置；首次进入或深链没有记录时，
 * 再把当前笔记滚进可视区，避免它落在屏幕外。
 */
const restoreScroll = (scroll: HTMLElement): void => {
    const box = scrollBoxOf(scroll);

    // 窄屏把位置记在整栏上，和桌面的树偏移不是同一把尺子，只按当前项定位
    const saved = box === scroll ? readScrollTop() : null;
    if (saved !== null) {
        // 有上次位置就以它为准：用户可能刻意滚到别处看目录，不要强行拉回当前项
        box.scrollTop = saved;
        return;
    }

    // 没有记录（首次进入、深链）时，把当前笔记带进视野
    const current = scroll.querySelector<HTMLElement>('a.menu-flag.current');
    if (!current) return;

    const area = box.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    // 祖先文件夹被手动折叠时当前项没有布局，跳过
    if (!item.height) return;

    if (item.top < area.top + SCROLL_PAD) {
        box.scrollTop += item.top - area.top - SCROLL_PAD;
    } else if (item.bottom > area.bottom - SCROLL_PAD) {
        box.scrollTop += item.bottom - area.bottom + SCROLL_PAD;
    }
};

const readState = (): SavedState => {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? (parsed as SavedState) : {};
    } catch {
        return {};
    }
};

const writeState = (state: SavedState): void => {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
        // 隐私模式下 localStorage 不可写，折叠退化成仅本次会话生效
    }
};

const applyOpen = (list: HTMLElement, toggle: HTMLElement | null, open: boolean): void => {
    list.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
};

export function initGardenMenu(): (() => void) | void {
    const root = document.querySelector<HTMLElement>('[data-garden-explorer]');
    const scroll = document.querySelector<HTMLElement>('[data-garden-scroll]');
    if (!root && !scroll) return;

    const cleanups: Array<() => void> = [];

    if (root && root.dataset.gardenReady !== 'true') {
        root.dataset.gardenReady = 'true';
        const saved = readState();

        root.querySelectorAll<HTMLElement>('.garden-children[data-folderpath]').forEach((list) => {
            const path = list.dataset.folderpath;
            if (!path) return;
            const toggle = list.closest('li')?.querySelector<HTMLElement>('.menu-folder-row') ?? null;
            // 记住的状态优先于服务端按「当前页祖先链」算出的默认值
            if (path in saved) applyOpen(list, toggle, saved[path]);
        });

        if (scroll) restoreScroll(scroll);

        const onClick = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            const toggle = target?.closest<HTMLElement>('.menu-folder-row');
            if (!toggle) return;
            event.preventDefault();
            const item = toggle.closest('li');
            const list = item?.querySelector<HTMLElement>('.garden-children') ?? null;
            const path = list?.dataset.folderpath;
            if (!list || !path) return;

            const next = list.hidden;
            applyOpen(list, toggle, next);
            saved[path] = next;
            writeState(saved);
        };
        root.addEventListener('click', onClick);
        cleanups.push(() => {
            root.removeEventListener('click', onClick);
            delete root.dataset.gardenReady;
        });
    }

    if (scroll && scroll.dataset.fadeReady !== 'true') {
        scroll.dataset.fadeReady = 'true';

        const update = () => {
            const state = gardenTreeFadeState(getComputedStyle(scroll).overflowY, scroll.scrollTop, scroll.clientHeight, scroll.scrollHeight);
            scroll.classList.toggle('is-faded-top', state.fadedTop);
            scroll.classList.toggle('is-faded-bottom', state.fadedBottom);
        };

        // 桌面树自身滚动时更新渐隐与位置；窄屏整栏滚时树 scroll 不触发，也不开树遮罩
        const onScroll = () => {
            update();
            saveScrollTop(scrollBoxOf(scroll).scrollTop);
        };

        scroll.addEventListener('scroll', onScroll, { passive: true });

        // 展开/收起文件夹或换页后会改变内容高度，尺寸监听顺带修正底部渐隐
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(update);
            observer.observe(scroll);
            if (scroll.firstElementChild) observer.observe(scroll.firstElementChild);
        }

        update();

        cleanups.push(() => {
            // 换页前再存一次，避免用户刚点链接、滚动事件还没落盘就换页
            saveScrollTop(scrollBoxOf(scroll).scrollTop);
            scroll.removeEventListener('scroll', onScroll);
            observer?.disconnect();
            delete scroll.dataset.fadeReady;
        });
    }

    return () => {
        cleanups.forEach((fn) => fn());
    };
}
