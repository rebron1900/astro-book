/**
 * 灯箱切图占位图（`.plb-slide` 的内联 `background-image`）的生命周期。
 *
 * 占位图只在「目标图还没出来」时负责垫底；成图一到位就必须撤掉，
 * 否则它会一直盖在氛围背景上，在 padding 边缘形成硬边（移动端顶部/底部横线）。
 */
export interface SlidePlaceholderLayer {
    el: { style: { backgroundImage: string } };
    img: {
        complete: boolean;
        naturalWidth: number;
        addEventListener: (type: 'load', listener: () => void) => void;
    };
}

/** 成图是否已经可用（已解码出尺寸）。 */
export function placeholderDone(img: { complete: boolean; naturalWidth: number }): boolean {
    return img.complete && img.naturalWidth > 0;
}

/** 清空内联占位图；返回是否真的清掉了东西。 */
export function clearSlidePlaceholder(layer: SlidePlaceholderLayer): boolean {
    if (!layer.el.style.backgroundImage) return false;
    layer.el.style.backgroundImage = '';
    return true;
}

/** 成图已就绪就立刻撤掉占位（命中缓存时不会再有 load 事件）。 */
export function syncSlidePlaceholder(layer: SlidePlaceholderLayer): boolean {
    return placeholderDone(layer.img) ? clearSlidePlaceholder(layer) : false;
}

/** 给一层挂上 load 监听：`img` 加载完成时撤掉该层的占位图。 */
export function bindSlidePlaceholder(layer: SlidePlaceholderLayer): void {
    layer.img.addEventListener('load', () => clearSlidePlaceholder(layer));
    syncSlidePlaceholder(layer);
}
