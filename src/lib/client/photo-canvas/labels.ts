/**
 * 漫游画布的分组标题层（DOM 覆盖层，随相机同步位置）。
 *
 * 与引擎解耦：只负责生成标题节点、跟随帧更新位置与宽度、点击聚焦分组。
 *
 * 性能约定（日期分组 50+ 个群岛时会非常关键）：
 * - 位置只写 `transform: translate3d()`，不写 `left`/`top`：合成层位移不触发布局；
 * - 只更新视口内（含缓冲）的标题，视口外只切一次 `visibility` 后跳过写入；
 * - 坐标 / 宽度按 0.5px 量化并缓存，纯平移且未跨半像素时不重复写 DOM，
 *   `max-width` 只在缩放变化或标题重新进入视口时写；
 * - 排序按钮的 tooltip 懒创建并全层共用一个实例，`render()` 不再预建 N 个 tippy。
 */
import { ISLAND_LABEL_HEIGHT, ISLAND_SPACING, worldRectToScreen } from '../../vendor/photo-canvas';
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
    position: (frame: FrameState, layout?: LabelLayout) => void;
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
    /** 上次写入的量化值，用于脏检查。 */
    transform: string;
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

    return {
        render: (islands) => {
            if (!layer) return;
            clear();
            controller = new AbortController();
            const { signal } = controller;
            for (const island of islands) {
                const el = build(island, signal);
                layer.appendChild(el);
                labels.push({ el, island, visible: false, transform: '', maxWidth: -1 });
            }
        },
        position: (frame, layout = {}) => {
            if (labels.length === 0) return;
            const { camera, viewport } = frame;
            const scale = camera.scale;
            // 标题贴着群岛顶部标题带的底线；transform 里的 -100% 让标题落在上方行距内
            const band = ISLAND_LABEL_HEIGHT * scale;
            const gapPx = quantize(layout.gap ?? DEFAULT_LABEL_GAP);
            const buffer = LABEL_VIEWPORT_BUFFER;
            const vw = viewport.width;
            const vh = viewport.height;
            for (const entry of labels) {
                const screen = worldRectToScreen(camera, viewport, entry.island.rect);
                const anchor = screen.y + band;
                // 宽度上限 = 本格宽度 + 行间距的 80%，右侧至少留 20% 行距给相邻分组；
                // 这里必须换算成屏幕 px，不能再套 world 坐标下的 40px 下限，否则缩小后会越界压到隔壁标题
                const maxWidth = quantize(Math.max(1, (entry.island.rect.w + ISLAND_SPACING * 0.8) * scale));
                // 左边界按标题自身的宽度上限判断：高倍缩放下群岛很窄，
                // 用 rect.w 会让还有小半截标题能露出来的群岛被提前裁掉
                const inView =
                    screen.x + maxWidth > -buffer &&
                    screen.x < vw + buffer &&
                    anchor > -buffer &&
                    screen.y < vh + buffer;

                if (!inView) {
                    // 视口外不写几何：只切一次 visibility，跳过布局与样式计算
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
                    // 重新进入视口时宽度与字号可能已过期，下面按缓存比较后补写
                }

                const x = quantize(screen.x);
                const y = quantize(anchor);
                const transform = `translate3d(${x}px, ${y}px, 0) translateY(calc(-100% - ${gapPx}px))`;
                if (transform !== entry.transform) {
                    entry.el.style.transform = transform;
                    entry.transform = transform;
                }
                // 纯平移时 max-width 不变，不重复写：只有缩放或重新进入视口才写
                if (maxWidth !== entry.maxWidth) {
                    entry.el.style.maxWidth = `${maxWidth}px`;
                    entry.maxWidth = maxWidth;
                }
            }
        },
        invalidate: () => {
            for (const entry of labels) {
                entry.transform = '';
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
