/**
 * 右侧栏（.book-toc-content）的 View Transition 命名时机。
 *
 * 带 view-transition-name 的元素会被单独抓成一张快照：前后两页都有侧栏时它保持静止，
 * 这是想要的效果。但如果两边不一致（例如从普通页进相册/友链这类宽样式页，目标页压根没有侧栏），
 * 旧侧栏就会作为一张独立快照压在新页面上闪一下再消失。
 *
 * 所以在 `astro:before-preparation` 里挂住 loader：等目标文档拉下来、解析成 newDocument 之后，
 * 只在「两边都有侧栏」时保留名字，否则把元素并回整页快照，让侧栏跟着页面一起进场/退场。
 * 判断发生在 startViewTransition 之前，所以对旧页面的快照同样有效。
 */

const TOC = '.book-toc-content';
const MENU = '.book-menu-content';
const RAIL = '.canvas-rail';
const PHOTOS_PAGE = '.photos-page';

type PreparationEvent = Event & {
    newDocument: Document;
    loader: () => Promise<void>;
};

function setNamed(el: HTMLElement, named: boolean, customName?: string): void {
    if (!named) el.style.setProperty('view-transition-name', 'none');
    else if (customName) el.style.setProperty('view-transition-name', customName);
    else el.style.removeProperty('view-transition-name');
}

function clearGalleryTransitionState(): void {
    document.documentElement.removeAttribute('data-gallery-transition');
    document.querySelectorAll<HTMLElement>(MENU).forEach((el) => el.style.removeProperty('view-transition-name'));
    document.querySelectorAll<HTMLElement>(RAIL).forEach((el) => el.style.removeProperty('view-transition-name'));
}

let registered = false;

export function initTocViewTransition(): void {
    if (registered) return;
    registered = true;

    document.addEventListener('astro:page-load', () => {
        clearGalleryTransitionState();
    });

    document.addEventListener('astro:before-preparation', (rawEvent) => {
        const event = rawEvent as PreparationEvent;

        // 上一次导航可能把内联覆盖留在了当前侧栏上（进入有侧栏的页面时用过），
        // 下一次过渡前先恢复，让它重新按「两边都有侧栏」参与配对。
        document.querySelectorAll<HTMLElement>(TOC).forEach((el) => setNamed(el, true));
        clearGalleryTransitionState();

        const load = event.loader;
        event.loader = async () => {
            await load();
            const newDoc = event.newDocument;
            const incoming = newDoc?.querySelector<HTMLElement>(TOC) ?? null;
            const current = document.querySelector<HTMLElement>(TOC);
            if (current && !incoming) setNamed(current, false); // 目标页没有侧栏：让旧侧栏随旧页面退场
            else if (incoming && !current) setNamed(incoming, false); // 当前页没有侧栏：让新侧栏随新页面进场

            // 博客 ↔ 全屏相册的双向 View Transitions 形变过渡：
            // 桌面端将常规侧栏 (.book-menu-content) 与悬浮图标竖条 (.canvas-rail) 绑定为同一个
            // view-transition-name（photos-shell-nav），由浏览器在 GPU 合成层完成位置与尺寸形变；
            // 相册内部切子相册时保持静止不闪烁；移动端（< 47.85rem）两栏均隐藏，交给底部 TabBar 过渡。
            const fromPhotos = Boolean(document.querySelector(PHOTOS_PAGE));
            const toPhotos = Boolean(newDoc?.querySelector(PHOTOS_PAGE));
            const isDesktop = window.matchMedia('(min-width: 47.85rem)').matches;
            const curMenu = document.querySelector<HTMLElement>(MENU);
            const nextMenu = newDoc?.querySelector<HTMLElement>(MENU) ?? null;
            const curRail = document.querySelector<HTMLElement>(RAIL);
            const nextRail = newDoc?.querySelector<HTMLElement>(RAIL) ?? null;

            if (!fromPhotos && toPhotos) {
                document.documentElement.setAttribute('data-gallery-transition', 'enter');
                newDoc?.documentElement.setAttribute('data-gallery-transition', 'enter');
                if (isDesktop && curMenu && nextRail) {
                    setNamed(curMenu, true, 'photos-shell-nav');
                    if (nextMenu) setNamed(nextMenu, false);
                    setNamed(nextRail, true, 'photos-shell-nav');
                } else {
                    if (curMenu) setNamed(curMenu, false);
                    if (nextMenu) setNamed(nextMenu, false);
                    if (nextRail) setNamed(nextRail, false);
                }
            } else if (fromPhotos && !toPhotos) {
                document.documentElement.setAttribute('data-gallery-transition', 'leave');
                newDoc?.documentElement.setAttribute('data-gallery-transition', 'leave');
                if (isDesktop && curRail && nextMenu) {
                    if (curMenu) setNamed(curMenu, false);
                    setNamed(curRail, true, 'photos-shell-nav');
                    setNamed(nextMenu, true, 'photos-shell-nav');
                } else {
                    if (curMenu) setNamed(curMenu, false);
                    if (curRail) setNamed(curRail, false);
                    if (nextMenu) setNamed(nextMenu, false);
                }
            } else if (fromPhotos && toPhotos) {
                document.documentElement.setAttribute('data-gallery-transition', 'within');
                newDoc?.documentElement.setAttribute('data-gallery-transition', 'within');
                if (curMenu) setNamed(curMenu, false);
                if (nextMenu) setNamed(nextMenu, false);
                if (isDesktop && curRail && nextRail) {
                    setNamed(curRail, true, 'photos-shell-nav');
                    setNamed(nextRail, true, 'photos-shell-nav');
                } else {
                    if (curRail) setNamed(curRail, false);
                    if (nextRail) setNamed(nextRail, false);
                }
            }
        };
    });
}
