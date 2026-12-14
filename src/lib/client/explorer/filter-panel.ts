/**
 * 相册浏览器筛选面板的开合与优先级。
 *
 * 单独成模块的原因：面板会被搬进画布或地图视图（`.pce-filter` 的挂载位置
 * 随视图变化），但开合规则只有一套——点击外部/关闭按钮收起，`Esc` 先关
 * 面板并吃掉这次按键，避免同时退出漫游或地图。
 */
export interface FilterPanelOptions {
    panel: HTMLElement | null;
    toggles: HTMLButtonElement[];
    closeButton: HTMLButtonElement | null;
    signal: AbortSignal;
}

export interface FilterPanelController {
    setOpen: (open: boolean) => void;
    isOpen: () => boolean;
    toggle: () => void;
}

export function createFilterPanel({ panel, toggles, closeButton, signal }: FilterPanelOptions): FilterPanelController {
    const setOpen = (open: boolean) => {
        if (!panel) return;
        panel.hidden = !open;
        for (const toggle of toggles) {
            toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
            toggle.classList.toggle('is-open', open);
        }
    };
    const isOpen = () => Boolean(panel && !panel.hidden);

    for (const toggle of toggles) {
        toggle.addEventListener(
            'click',
            (event) => {
                event.stopPropagation();
                setOpen(!isOpen());
            },
            { signal }
        );
    }
    closeButton?.addEventListener('click', () => setOpen(false), { signal });

    if (!panel) return { setOpen, isOpen, toggle: () => setOpen(!isOpen()) };

    document.addEventListener(
        'pointerdown',
        (event) => {
            if (!isOpen()) return;
            const target = event.target as Node | null;
            if (target && (panel.contains(target) || toggles.some((toggle) => toggle.contains(target)))) return;
            setOpen(false);
        },
        { signal }
    );

    // 必须比「地图视图 Esc 返回画布」先注册：面板吃掉这次 Esc，
    // 否则一次按键会同时关面板并退出地图。
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Escape' || !isOpen()) return;
            setOpen(false);
            event.stopImmediatePropagation();
        },
        { signal }
    );

    return { setOpen, isOpen, toggle: () => setOpen(!isOpen()) };
}
