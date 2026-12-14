/**
 * 灯箱切图的纯展示判定（不碰 DOM，便于单测）。
 *
 * 两条硬规则：
 * - 切图时旧层朝反方向滑出并淡出（不留原地垫底遮挡），新层同向滑入并淡入，
 *   退场计时结束或连切时立即清空隐藏；
 * - 原图异步加载的回调只能写给发起请求时的那一层，快速连切时旧图不得覆盖新图。
 */

export interface SlideSwapPlan {
    /** 是否执行双向滑入/滑出过渡。 */
    animateSwap: boolean;
    /** 新层入场位移的起点。 */
    incomingX: string;
    /** 旧层退场位移的终点。 */
    outgoingX: string;
    /** 目标图的 ThumbHash 内联地址；没有则为空串。 */
    placeholder: string;
}

export function planSlideSwap(input: {
    changed: boolean;
    animate: boolean;
    direction: number;
    placeholder?: string;
}): SlideSwapPlan {
    const placeholder = input.placeholder || '';
    if (!input.changed || !input.animate) {
        return { animateSwap: false, incomingX: '0px', outgoingX: '0px', placeholder };
    }
    const forward = input.direction > 0;
    return {
        animateSwap: true,
        incomingX: forward ? '48px' : '-48px',
        outgoingX: forward ? '-48px' : '48px',
        placeholder
    };
}

/** 异步原图加载完成时，结果是否可以写入当前层。 */
export function canApplyLoadedImage(input: {
    token: number;
    activeToken: number;
    target: HTMLImageElement | null;
    currentImg: HTMLImageElement | null;
    isOpen: boolean;
}): boolean {
    if (!input.isOpen) return false;
    if (input.token !== input.activeToken) return false;
    if (!input.target) return false;
    return input.target === input.currentImg;
}
