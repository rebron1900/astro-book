/**
 * 漫游画布的分组标题层（DOM 覆盖层，随相机同步位置）。
 *
 * 与引擎解耦：只负责生成标题节点、跟随帧更新位置与宽度、点击聚焦分组。
 *
 * 性能约定（日期分组 50+ 个群岛时会非常关键）：
 * - **平移只写标题层容器一次 `transform`**：全景缩放下 55 个标题全在视口内，
 *   逐个子标题写 `translate3d(...)` 会让 Blink 每帧重算 55 个合成层
 *   （实测 40~202ms/帧）；改成容器单层平移后 <1ms；
 * - 子标题只用 `left`/`bottom` 写一次静态坐标（相对当前缩放锚点），
 *   竖向贴底由 `bottom` 承接，不再给每个标题挂 `transform`；
 * - 缩放 / 间距 / 视口变化才递增「锚点代次」并重算可见标题；
 *   纯平移帧 0 次子标题写入，只有进出视口的标题切一次 `visibility`；
 * - 只认视口内（含缓冲）的标题，视口外不写几何；
 * - 排序按钮的 tooltip 懒创建并全层共用一个实例，`render()` 不再预建 N 个 tippy。
 */
import { ISLAND_LABEL_HEIGHT, ISLAND_SPACING } from '../../vendor/photo-canvas';
import type { FrameState, Island } from '../../vendor/photo-canvas';
import { createTippy } from '../tippy';

/** 视口外缓冲（屏幕 px）：标题提前于群岛进入视口时就要定位，避免边缘闪跳 */
export const LABEL_VIEWPORT_BUFFER = 160;
/** 坐标量化步长（屏幕 px）：亚像素平移不重复写 DOM，同时保证 0.5px 平滑 */
export const LABEL_POSITION_STEP = 0.5;
/** 未传间距时的默认值（屏幕 px），与 label-style 在 1:1 缩放下的取值一致 */
export const DEFAULT_LABEL_GAP = 12;

export interface IslandLabelsOptions {
    layer: HTMLElement | null;
    getSortOrder: () => 'newest' | 'oldest';
    onSortToggle: () => void;
    /** 点击标题或张数时让引擎飞到该分组。 */
    focusIsland: (key: string) => void;
}

export interface IslandLabelsController {
    /** 群岛集合变化时重建标题节点。 */
    render: (islands: Island[]) => void;
    /** 当前标题数量（用于判断是否需要重建空态）。 */
    count: () => number;
    /**
     * 每帧按相机更新位置与宽度。
     * @param layout.gap 标题底边与照片顶边的间距（屏幕 px）
     *
     * 字号由标题层上的 --canvas-label-size 统一继承：实测逐帧写内联 font-size
     * 会让每个标题的字形/文本各自失效，比整层继承贵一个数量级，不要改回去。
     */
    position: (frame: FrameState, layout?: LabelLayout) => boolean;
    /** 强制下一次 position 重写全部可见标题（隐藏后重新显示、视图尺寸变化时用）。 */
    invalidate: () => void;
    /** 收起排序按钮的共享 tooltip（档位切换把按钮藏起来时用）。 */
    hideTooltip: () => void;
    /** 清空标题与提示（降级、销毁时调用）。 */
    clear: () => void;
    destroy: () => void;
}

export interface LabelLayout {
    gap?: number;
}

type TipInstance = ReturnType<typeof createTippy>[number];

type LabelEntry = {
    el: HTMLElement;
    island: Island;
    /** 当前是否按「视口内」渲染（false 时 visibility: hidden 且不写几何）。 */
    visible: boolean;
    /** 静态坐标是按哪一代锚点写的；与 layoutEpoch 不同就要补写一次。 */
    epoch: number;
    /** 上次写入的量化值（相对标题层左上角），用于脏检查。 */
    left: number;
    bottom: number;
    maxWidth: number;
};

/** 半像素量化：值先放大再取整，避免 toFixed 的字符串抖动。 */
const quantize = (value: number, step = LABEL_POSITION_STEP) => Math.round(value / step) * step;

export function createIslandLabels(options: IslandLabelsOptions): IslandLabelsController {
    const { layer } = options;
    let labels: LabelEntry[] = [];
    let controller = new AbortController();
    /** 标题层上的委托监听（tooltip）：生命周期跟控制器一致，destroy 时解绑。 */
    const layerListeners = new AbortController();
    /** 排序按钮 tooltip：全层共用一个手动触发的实例，首次悬停才创建。 */
    let sortTip: TipInstance | null = null;
    let tipButton: HTMLElement | null = null;

    /* ------------------------- 锚点 / 代次（平移交给容器） ------------------------- */
    /** 每换一次缩放锚点就 +1；子标题记下自己按哪一代写的坐标。 */
    let layoutEpoch = 0;
    /** 锚点：当时的缩放、间距、世界原点在屏幕上的平移分量、视口尺寸。 */
    let anchorScale = 0;
    let anchorGap = DEFAULT_LABEL_GAP;
    let anchorOffsetX = 0;
    let anchorOffsetY = 0;
    let anchorViewportW = 0;
    let anchorViewportH = 0;
    /** 上次写给容器的平移（字符串缓存，避免重复写同一个 transform）。 */
    let layerTransform: string | null = null;
    /** invalidate() 请求：下一帧重新建锚点（必要时把可见标题全部重写）。 */
    let forceRebase = false;

    const setLayerTransform = (x: number, y: number, k = 1) => {
        if (!layer) return;
        const next = k === 1 ? `translate3d(${x}px, ${y}px, 0)` : `translate3d(${x}px, ${y}px, 0) scale(${k})`;
        if (next === layerTransform) return;
        layer.style.transform = next;
        layerTransform = next;
    };

    const destroyTip = () => {
        tipButton = null;
        if (!sortTip) return;
        try {
            sortTip.destroy();
        } catch {
            // tippy 已被别处回收时忽略
        }
        sortTip = null;
    };

    const ensureSortTip = (): TipInstance | null => {
        if (sortTip) return sortTip;
        if (!layer) return null;
        sortTip =
            createTippy(layer, {
                trigger: 'manual',
                content: '',
                placement: 'top',
                touch: false,
                zIndex: 100001,
                appendTo: () => document.body
            })[0] ?? null;
        return sortTip;
    };

    const showSortTip = (button: HTMLElement) => {
        // 同一按钮上重复 pointerover / 子元素冒泡时不要再 show 一遍
        if (button === tipButton) return;
        const tip = ensureSortTip();
        if (!tip) return;
        const content = button.getAttribute('aria-label') || '';
        tip.setContent(content);
        tip.setProps({ getReferenceClientRect: () => button.getBoundingClientRect() });
        tipButton = button;
        tip.show();
    };

    const hideSortTip = () => {
        tipButton = null;
        sortTip?.hide();
    };

    const clear = () => {
        controller.abort();
        destroyTip();
        layer?.replaceChildren();
        labels = [];
        // 节点全没了：锚点作废，下一帧重新建锚点并从零写位置
        layoutEpoch = 0;
        forceRebase = false;
        anchorScale = 0;
        layerTransform = null;
        if (layer) layer.style.transform = 'translate3d(0px, 0px, 0)';
    };

    const build = (island: Island, signal: AbortSignal): HTMLElement => {
        const label = document.createElement('div');
        label.className = 'canvas-island-label';
        label.dataset.islandKey = island.key;
        // 先隐藏：首帧 position() 只对可见群岛写 visibility，视口外的一次都不写
        label.style.visibility = 'hidden';

        const head = document.createElement('div');
        head.className = 'canvas-island-head';

        const focus = document.createElement('button');
        focus.type = 'button';
        focus.className = 'canvas-island-focus';
        focus.setAttribute('aria-label', `聚焦「${island.label}」分组，${island.count} 张照片`);
        const name = document.createElement('span');
        name.className = 'canvas-island-name';
        // 日期分组在低缩放时只显示「YY.MM」，避免「2026 年 12 月」被截成「2026 年…」
        const month = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(island.label);
        if (month) {
            const long = document.createElement('span');
            long.className = 'canvas-island-name-long';
            long.textContent = island.label;
            const short = document.createElement('span');
            short.className = 'canvas-island-name-short';
            short.textContent = `${month[1].slice(2)}.${month[2].padStart(2, '0')}`;
            name.append(long, short);
        } else {
            name.textContent = island.label;
        }
        focus.append(name);
        focus.addEventListener(
            'click',
            (event) => {
                event.stopPropagation();
                options.focusIsland(island.key);
            },
            { signal }
        );

        const sort = document.createElement('button');
        sort.type = 'button';
        sort.className = 'canvas-island-sort';
        const order = options.getSortOrder();
        sort.dataset.canvasSort = order;
        const sortLabel =
            order === 'newest' ? '当前最新优先，点击切换为最早优先' : '当前最早优先，点击切换为最新优先';
        sort.setAttribute('aria-label', sortLabel);
        sort.innerHTML =
            '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v15"></path><path d="M6 13l6 6 6-6"></path></svg>';
        // 不暂停 / 不冒泡，避免排序点击被当成聚焦分组或画布拖拽的起点
        sort.addEventListener('pointerdown', (event) => event.stopPropagation(), { signal });
        sort.addEventListener(
            'click',
            (event) => {
                event.preventDefault();
                event.stopPropagation();
                options.onSortToggle();
            },
            { signal }
        );

        head.append(focus, sort);

        const sub = document.createElement('span');
        sub.className = 'canvas-island-sub';
        const count = document.createElement('span');
        count.className = 'canvas-island-count';
        count.textContent = `${island.count} 张`;
        sub.append(count);
        if (island.period) {
            const period = document.createElement('span');
            period.className = 'canvas-island-period';
            period.textContent = island.period;
            sub.append(period);
        }
        sub.addEventListener(
            'click',
            (event) => {
                event.stopPropagation();
                options.focusIsland(island.key);
            },
            { signal }
        );

        label.append(head, sub);
        return label;
    };

    // tooltip 事件委托：只绑定一次在标题层容器上，节点重建后依然有效
    if (layer) {
        const { signal } = layerListeners;
        const sortButtonOf = (target: EventTarget | null): HTMLElement | null => {
            const node = target as Element | null;
            const button = node?.closest?.('.canvas-island-sort') as HTMLElement | null;
            return button && layer.contains(button) ? button : null;
        };
        layer.addEventListener(
            'pointerover',
            (event) => {
                if ((event as PointerEvent).pointerType === 'touch') return;
                const button = sortButtonOf(event.target);
                if (button) showSortTip(button);
            },
            { signal }
        );
        layer.addEventListener(
            'pointerout',
            (event) => {
                const button = sortButtonOf(event.target);
                if (!button || button !== tipButton) return;
                // 指针只是在按钮内部换到 svg/path 上时不算离开，否则悬停会来回闪
                const next = (event as PointerEvent).relatedTarget as Node | null;
                if (next && button.contains(next)) return;
                hideSortTip();
            },
            { signal }
        );
        layer.addEventListener(
            'focusin',
            (event) => {
                const button = sortButtonOf(event.target);
                if (button) showSortTip(button);
            },
            { signal }
        );
        layer.addEventListener('focusout', () => hideSortTip(), { signal });
    }

    /** 按当前锚点写一次静态坐标：left + bottom（贴底，等效旧的 translateY(-100%) 抬升）。 */
    const writeEntry = (entry: LabelEntry) => {
        const scale = anchorScale;
        const rect = entry.island.rect;
        const left = quantize(rect.x * scale + anchorOffsetX);
        const band = rect.y * scale + anchorOffsetY + ISLAND_LABEL_HEIGHT * scale;
        const bottom = quantize(anchorViewportH - band + anchorGap);
        const maxWidth = quantize(Math.max(1, (rect.w + ISLAND_SPACING * 0.8) * scale));
        if (left !== entry.left) {
            entry.el.style.left = `${left}px`;
            entry.left = left;
        }
        if (bottom !== entry.bottom) {
            entry.el.style.bottom = `${bottom}px`;
            entry.bottom = bottom;
        }
        if (maxWidth !== entry.maxWidth) {
            entry.el.style.maxWidth = `${maxWidth}px`;
            entry.maxWidth = maxWidth;
        }
        entry.epoch = layoutEpoch;
    };

    return {
        render: (islands) => {
            if (!layer) return;
            clear();
            controller = new AbortController();
            const { signal } = controller;
            for (const island of islands) {
                const el = build(island, signal);
                layer.appendChild(el);
                labels.push({ el, island, visible: false, epoch: -1, left: NaN, bottom: NaN, maxWidth: -1 });
            }
        },
        position: (frame, layout = {}) => {
            if (!layer || labels.length === 0) return false;
            const { camera, viewport } = frame;
            const scale = camera.scale;
            const gap = quantize(layout.gap ?? DEFAULT_LABEL_GAP);
            // worldRectToScreen 的常数项：世界原点映射到屏幕的平移分量
            const offsetX = viewport.width / 2 - camera.x * scale;
            const offsetY = viewport.height / 2 - camera.y * scale;
            const k = anchorScale > 0 ? scale / anchorScale : 1;
            const zoomChanged = scale !== anchorScale || gap !== anchorGap;
            // 连续缩放中（frame.moving 且缩放比仍在 ±20% 内）只改容器 transform，不逐个重算 50+ 标题；
            // 缩放停下或跨度较大时再重设锚点，保持文字锐利与字号精确。
            const deferZoomRebase = Boolean(frame.moving) && layoutEpoch > 0 && !forceRebase && k >= 0.82 && k <= 1.22;
            const rebase =
                forceRebase ||
                layoutEpoch === 0 ||
                viewport.width !== anchorViewportW ||
                viewport.height !== anchorViewportH ||
                (zoomChanged && !deferZoomRebase);

            if (rebase) {
                // 缩放 / 间距 / 视口变了：换一代锚点，容器平移归零，可见标题重写静态坐标
                forceRebase = false;
                layoutEpoch += 1;
                anchorScale = scale;
                anchorGap = gap;
                anchorOffsetX = offsetX;
                anchorOffsetY = offsetY;
                anchorViewportW = viewport.width;
                anchorViewportH = viewport.height;
                setLayerTransform(0, 0, 1);
            } else {
                // 纯平移或连续缩放中：整层一次 translate3d(+scale)，子标题一个都不碰
                const tx = quantize(offsetX - anchorOffsetX * k);
                const ty = quantize(offsetY - anchorOffsetY * k);
                setLayerTransform(tx, ty, k);
                if (frame.moving && scale !== anchorScale) {
                    return false;
                }
            }

            const buffer = LABEL_VIEWPORT_BUFFER;
            const vw = viewport.width;
            const vh = viewport.height;
            for (const entry of labels) {
                const rect = entry.island.rect;
                const sx = rect.x * scale + offsetX;
                const sy = rect.y * scale + offsetY;
                // 左边界按标题自身的宽度上限判断：高倍缩放下群岛很窄，
                // 用 rect.w 会让还有小半截标题能露出来的群岛被提前裁掉
                const maxWidth = Math.max(1, (rect.w + ISLAND_SPACING * 0.8) * scale);
                const anchorY = sy + ISLAND_LABEL_HEIGHT * scale;
                const inView =
                    sx + maxWidth > -buffer &&
                    sx < vw + buffer &&
                    anchorY > -buffer &&
                    sy < vh + buffer;

                if (!inView) {
                    // 视口外不写几何：只切一次 visibility，跳过样式与布局
                    if (entry.visible) {
                        entry.visible = false;
                        entry.el.style.visibility = 'hidden';
                        // 标题被移出视口时，挂在它上面的 tooltip 也要收起来
                        if (tipButton && entry.el.contains(tipButton)) hideSortTip();
                    }
                    continue;
                }
                if (!entry.visible) {
                    entry.visible = true;
                    entry.el.style.visibility = '';
                }
                // 新进视口 / 刚换算过锚点的标题补写一次静态坐标，之后纯平移不再碰它
                if (entry.epoch !== layoutEpoch) writeEntry(entry);
            }
            return rebase;
        },
        invalidate: () => {
            // 下一帧重建锚点：容器平移归零，可见标题的静态坐标全部重写（不看缓存）
            forceRebase = true;
            for (const entry of labels) {
                entry.left = NaN;
                entry.bottom = NaN;
                entry.maxWidth = -1;
            }
        },
        hideTooltip: hideSortTip,
        clear,
        count: () => labels.length,
        destroy: () => {
            clear();
            layerListeners.abort();
            if (layer) layer.replaceChildren();
        }
    };
}
