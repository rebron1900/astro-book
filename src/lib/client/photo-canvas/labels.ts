/**
 * 漫游画布的分组标题层（DOM 覆盖层，随相机同步位置）。
 *
 * 与引擎解耦：只负责生成标题节点、跟随帧更新位置与宽度、点击聚焦分组。
 */
import { ISLAND_LABEL_HEIGHT, ISLAND_SPACING, worldRectToScreen } from '../../vendor/photo-canvas';
import type { FrameState, Island } from '../../vendor/photo-canvas';
import { createTippy } from '../tippy';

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
    /** 每帧按相机更新位置与宽度。 */
    position: (frame: FrameState) => void;
    /** 清空标题与提示（降级、销毁时调用）。 */
    clear: () => void;
    destroy: () => void;
}

type LabelEntry = { el: HTMLElement; island: Island };

export function createIslandLabels(options: IslandLabelsOptions): IslandLabelsController {
    const { layer } = options;
    let labels: LabelEntry[] = [];
    let tips: Array<ReturnType<typeof createTippy>[number]> = [];
    let controller = new AbortController();

    const destroyTips = () => {
        tips.forEach((tip) => tip.destroy());
        tips = [];
    };

    const clear = () => {
        controller.abort();
        destroyTips();
        layer?.replaceChildren();
        labels = [];
    };

    const build = (island: Island, signal: AbortSignal): HTMLElement => {
        const label = document.createElement('div');
        label.className = 'canvas-island-label';
        label.dataset.islandKey = island.key;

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
        tips.push(
            ...createTippy(sort, {
                content: sortLabel,
                placement: 'top',
                touch: false,
                zIndex: 100001,
                appendTo: () => document.body
            })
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

    return {
        render: (islands) => {
            if (!layer) return;
            clear();
            controller = new AbortController();
            const { signal } = controller;
            for (const island of islands) {
                const el = build(island, signal);
                layer.appendChild(el);
                labels.push({ el, island });
            }
        },
        position: (frame) => {
            if (labels.length === 0) return;
            const scale = frame.camera.scale;
            // 标题贴着群岛顶部标题带的底线；translateY(-100% - gap) 让标题落在上方行距内
            const band = ISLAND_LABEL_HEIGHT * scale;
            for (const entry of labels) {
                const screen = worldRectToScreen(frame.camera, frame.viewport, entry.island.rect);
                entry.el.style.left = `${screen.x.toFixed(1)}px`;
                entry.el.style.top = `${(screen.y + band).toFixed(1)}px`;
                // 宽度上限 = 本格宽度 + 行间距的 80%，右侧至少留 20% 行距给相邻分组；
                // 这里必须换算成屏幕 px，不能再套 world 坐标下的 40px 下限，否则缩小后会越界压到隔壁标题
                entry.el.style.maxWidth = `${Math.max(1, (entry.island.rect.w + ISLAND_SPACING * 0.8) * scale).toFixed(1)}px`;
            }
        },
        clear,
        count: () => labels.length,
        destroy: () => {
            clear();
        }
    };
}
