/**
 * 沉浸灯箱信息栏 / 评论 Tab 与移动端底部抽屉（展开、收起、抓取条拖拽、桌面断点同步）。
 */
import { canCollapseSheet, resolveTabClick } from './sheet';
import { attachSheetDrag } from './info-panel';

export type PanelTab = 'info' | 'comments';

export interface PanelSheetOptions {
    root: HTMLElement;
    sideToggle: HTMLButtonElement;
    sheetGrabber: HTMLButtonElement;
    sideHead: HTMLElement;
    infoTab: HTMLButtonElement;
    commentTab: HTMLButtonElement;
    paneInfo: HTMLElement;
    paneComments: HTMLElement;
    sideLabelEl: { setContent?: (content: string) => void } | null;
    isDesktop: () => boolean;
    signal: AbortSignal;
    getPhotoKey: () => string;
    ensureComments: (key: string) => void;
}

export function createPanelSheet(options: PanelSheetOptions) {
    let activeTab: PanelTab = 'info';
    const { root, signal } = options;

    const syncTabs = () => {
        const open = root.classList.contains('is-card-open');
        const sideLabel = open ? '收起信息栏' : '展开信息栏';
        options.sideToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        options.sideToggle.setAttribute('aria-label', sideLabel);
        options.sideLabelEl?.setContent?.(sideLabel);
        const grabberLabel = open ? '收起照片信息' : '展开照片信息';
        options.sheetGrabber.setAttribute('aria-label', grabberLabel);
        options.sheetGrabber.title = grabberLabel;
        for (const [button, name] of [
            [options.infoTab, 'info'],
            [options.commentTab, 'comments']
        ] as const) {
            const isActive = open && name === activeTab;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
        }
    };

    const setTab = (tab: PanelTab) => {
        activeTab = tab;
        options.paneInfo.hidden = tab !== 'info';
        options.paneComments.hidden = tab !== 'comments';
        syncTabs();
        if (tab === 'comments') options.ensureComments(options.getPhotoKey());
    };

    const collapseSheet = () => {
        if (!canCollapseSheet({ isDesktop: options.isDesktop(), isCardOpen: root.classList.contains('is-card-open') })) return;
        root.classList.remove('is-card-open');
        syncTabs();
    };

    const expandSheet = () => {
        if (root.classList.contains('is-card-open')) return;
        root.classList.add('is-card-open');
        setTab(activeTab);
    };

    const toggleSheet = () => {
        if (root.classList.contains('is-card-open')) collapseSheet();
        else expandSheet();
    };

    const toggleTab = (tab: PanelTab) => {
        const intent = resolveTabClick({
            isDesktop: options.isDesktop(),
            isCardOpen: root.classList.contains('is-card-open'),
            activeTab,
            clickedTab: tab
        });
        if (intent === 'collapse-card') {
            root.classList.remove('is-card-open');
            syncTabs();
            return;
        }
        root.classList.add('is-card-open');
        setTab(tab);
    };

    const desktopQuery = window.matchMedia('(min-width: 58.0625rem)');
    desktopQuery.addEventListener('change', (event) => {
        root.classList.toggle('is-card-open', event.matches);
        syncTabs();
    }, { signal });

    let grabberDragStartY = 0;
    let grabberTracking = false;
    let grabberDragged = false;
    options.sheetGrabber.addEventListener(
        'pointerdown',
        (event) => {
            if (event.button !== 0) return;
            grabberTracking = true;
            grabberDragged = false;
            grabberDragStartY = event.clientY;
        },
        { signal }
    );
    window.addEventListener(
        'pointermove',
        (event) => {
            if (!grabberTracking) return;
            const dy = event.clientY - grabberDragStartY;
            if (Math.abs(dy) > 8) grabberDragged = true;
            if (dy > 48) {
                grabberTracking = false;
                collapseSheet();
            } else if (dy < -48) {
                grabberTracking = false;
                expandSheet();
            }
        },
        { passive: true, signal }
    );
    const endGrabberDrag = () => {
        grabberTracking = false;
    };
    window.addEventListener('pointerup', endGrabberDrag, { passive: true, signal });
    window.addEventListener('pointercancel', endGrabberDrag, { passive: true, signal });
    options.sheetGrabber.addEventListener(
        'click',
        (event) => {
            event.stopPropagation();
            if (grabberDragged) {
                grabberDragged = false;
                return;
            }
            toggleSheet();
        },
        { signal }
    );

    options.infoTab.addEventListener('click', () => toggleTab('info'), { signal });
    attachSheetDrag(
        options.sideHead,
        () => root.classList.contains('is-card-open'),
        collapseSheet,
        signal
    );
    options.commentTab.addEventListener('click', () => toggleTab('comments'), { signal });
    options.sideToggle.addEventListener(
        'click',
        () => {
            if (root.classList.contains('is-card-open')) {
                root.classList.remove('is-card-open');
                syncTabs();
                return;
            }
            root.classList.add('is-card-open');
            setTab(activeTab);
        },
        { signal }
    );

    return {
        syncTabs,
        setTab,
        getTab: () => activeTab,
        resetTab: () => {
            activeTab = 'info';
        },
        collapseSheet,
        expandSheet
    };
}

export type PanelSheetController = ReturnType<typeof createPanelSheet>;
