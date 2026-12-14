/**
 * 灯箱切图的纯展示判定（不碰 DOM，便于单测）。
 *
 * 两条硬规则：
 * - 切图瞬间老照片必须立即撤场，不能留在下层淡出；
 * - 原图异步加载的回调只能写给发起请求时的那一层，快速连切时旧图不得覆盖新图。
 */

export interface SlideSwapPlan {
    /** 上一张所在层是否立即隐藏（切图时永远为 true）。 */
    hidePrevious: boolean;
    /** 是否清空上一张的 img src，避免隐藏层仍保留旧图。 */
    clearPrevious: boolean;
    /** 新层是否一上来就不透明（用目标图 ThumbHash 占位，只做位移过渡）。 */
    instant: boolean;
    /** 新层入场位移的起点。 */
    incomingX: string;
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
    if (!input.changed) {
        return { hidePrevious: false, clearPrevious: false, instant: false, incomingX: '0px', placeholder };
    }
    return {
        hidePrevious: true,
        clearPrevious: true,
        instant: true,
        incomingX: input.animate ? (input.direction > 0 ? '32px' : '-32px') : '0px',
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
