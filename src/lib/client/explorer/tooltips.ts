/**
 * 相册浏览器的统一 Tippy 注册。
 *
 * 画布顶栏、筛选按钮、返回键、缩放按钮都用这里同一套 `createTippy`
 * 参数（禁止系统默认 title 气泡），销毁时由调用方统一 `destroy()`。
 */
import { createTippy } from '../tippy';

export type TipInstance = ReturnType<typeof createTippy>[number];
export type TipPlacement = 'top' | 'bottom' | 'top-start';

export interface ExplorerTooltips {
    addTip: (target: Element | null, content: string, placement?: TipPlacement) => TipInstance | null;
    destroy: () => void;
}

/** 注册画布内的所有图标提示；返回添加器供动态内容（如「清空筛选」）复用。 */
export function createExplorerTooltips(): ExplorerTooltips {
    const tips: TipInstance[] = [];
    const addTip = (target: Element | null, content: string, placement: TipPlacement = 'bottom') => {
        if (!target) return null;
        target.removeAttribute('title');
        const created = createTippy(target, {
            content,
            placement,
            touch: false,
            zIndex: 100001,
            appendTo: () => document.body
        });
        tips.push(...created);
        return created[0] ?? null;
    };

    const credit = document.querySelector<HTMLElement>('[data-credit-toggle]');
    if (credit) {
        credit.removeAttribute('title');
        tips.push(
            ...createTippy(credit, {
                content:
                    '本页面通过 AI 借鉴 <a href="https://github.com/Afilmory/Afilmory" target="_blank" rel="noreferrer">Afilmory</a> 项目，感谢 <a href="https://github.com/Innei" target="_blank" rel="noreferrer">Innei</a>！<br>漫游画布使用 <a href="https://github.com/Afilmory/Afilmory/tree/main/packages/photo-canvas" target="_blank" rel="noreferrer">@afilmory/photo-canvas</a>（MIT License）渲染，照片墙 / 群岛布局源自该项目。',
                allowHTML: true,
                interactive: true,
                placement: 'top-start',
                trigger: 'mouseenter focus click',
                hideOnClick: true,
                theme: 'photo-credit',
                maxWidth: 460,
                zIndex: 100001,
                appendTo: () => document.body
            })
        );
    }

    document.querySelectorAll<HTMLElement>('.canvas-topright [data-view-btn="map"]').forEach((node) => addTip(node, '照片地图'));
    document.querySelectorAll<HTMLElement>('[data-filter-toggle]').forEach((node) => addTip(node, '筛选照片'));
    document.querySelectorAll<HTMLElement>('.canvas-login-btn').forEach((node) => addTip(node, '管理登录'));
    document.querySelectorAll<HTMLElement>('.canvas-back-mobile').forEach((node) =>
        addTip(node, node.getAttribute('aria-label') || '返回')
    );
    document.querySelectorAll<HTMLElement>('[data-canvas-zoom-out]').forEach((node) => addTip(node, '缩小', 'top'));
    document.querySelectorAll<HTMLElement>('[data-canvas-zoom-in]').forEach((node) => addTip(node, '放大', 'top'));
    document.querySelectorAll<HTMLElement>('[data-canvas-zoom]').forEach((node) =>
        addTip(node, '单击居中 · 双击输入比例', 'top')
    );
    document.querySelectorAll<HTMLElement>('[data-filter-close]').forEach((node) =>
        addTip(node, node.getAttribute('aria-label') || '关闭筛选')
    );

    return {
        addTip,
        destroy: () => {
            tips.forEach((tip) => tip.destroy());
            tips.length = 0;
        }
    };
}
