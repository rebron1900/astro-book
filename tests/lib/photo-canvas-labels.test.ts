import { parseHTML } from 'linkedom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createTippyMock, tipMock } = vi.hoisted(() => {
    const tip = {
        setContent: vi.fn(),
        setProps: vi.fn(),
        show: vi.fn(),
        hide: vi.fn(),
        destroy: vi.fn()
    };
    return { createTippyMock: vi.fn(() => [tip]), tipMock: tip };
});

vi.mock('../../src/lib/client/tippy', () => ({ createTippy: createTippyMock }));

import { createIslandLabels } from '../../src/lib/client/photo-canvas/labels';
import type { FrameState, Island } from '../../src/lib/vendor/photo-canvas';

const { document, window } = parseHTML('<!doctype html><html><body></body></html>');
vi.stubGlobal('document', document);

const island = (key: string, x: number, y: number, w = 200, h = 200): Island => ({
    key,
    kind: 'value',
    label: '2026 年 12 月',
    count: 12,
    rect: { x, y, w, h }
});

const frame = (camera = { x: 0, y: 0, scale: 1 }, viewport = { width: 1000, height: 800 }): FrameState =>
    ({ camera, viewport, islands: [] }) as unknown as FrameState;

/** linkedom 对未设置的样式返回 undefined，这里统一成空字符串再断言 */
const css = (el: HTMLElement, prop: string) =>
    ((el.style as unknown as Record<string, string | undefined>)[prop] ?? '') as string;

const clearWrites = (el: HTMLElement) => {
    el.style.transform = '';
    el.style.maxWidth = '';
    el.style.left = '';
    el.style.bottom = '';
};

/** 最近一次 setup 建出来的标题层（容器 transform 断言用） */
let lastLayer: HTMLElement;
const layer = () => lastLayer;

const setup = () => {
    const layer = document.createElement('div');
    layer.className = 'canvas-islands';
    document.body.appendChild(layer);
    const focusIsland = vi.fn();
    const onSortToggle = vi.fn();
    const controller = createIslandLabels({
        layer,
        getSortOrder: () => 'newest',
        onSortToggle,
        focusIsland
    });
    const labelOf = (key: string) => layer.querySelector<HTMLElement>(`[data-island-key="${key}"]`) as HTMLElement;
    lastLayer = layer;
    return { layer, controller, focusIsland, onSortToggle, labelOf };
};

beforeEach(() => {
    document.body.replaceChildren();
    createTippyMock.mockClear();
    Object.values(tipMock).forEach((fn) => (fn as ReturnType<typeof vi.fn>).mockClear());
});

describe('分组标题层：定位（容器单 transform + 锚点代次）', () => {
    it('首次定位：容器 transform 归零，子标题只写一次 left/bottom/max-width', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());

        const el = labelOf('a');
        // 整层承接平移：这一帧还没有位移
        expect(css(layer(), 'transform')).toBe('translate3d(0px, 0px, 0)');
        // 子标题不再挂 transform，用 left + bottom 贴住标题带底线
        expect(css(el, 'transform')).toBe('');
        expect(css(el, 'left')).toBe('500px');
        // bottom = 视口高 - (群岛 y + 标题带 56) + 间距 12 = 800 - 456 + 12
        expect(css(el, 'bottom')).toBe('356px');
        // 宽度上限 = 格宽 200 + 行间距 80%
        expect(css(el, 'maxWidth')).toBe('408px');
        expect(css(el, 'visibility')).toBe('');
    });

    it('纯平移：每帧只写 1 次容器 transform，0 次子标题写入', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        clearWrites(el);

        controller.position(frame({ x: 10, y: 6, scale: 1 }));
        expect(css(layer(), 'transform')).toBe('translate3d(-10px, -6px, 0)');
        expect(css(el, 'left')).toBe('');
        expect(css(el, 'bottom')).toBe('');
        expect(css(el, 'maxWidth')).toBe('');
        expect(css(el, 'transform')).toBe('');
    });

    it('亚像素平移按 0.5px 量化：未过半像素不写容器', () => {
        const { controller } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const layerEl = layer();
        clearWrites(layerEl);

        controller.position(frame({ x: 0.2, y: 0, scale: 1 }));
        expect(css(layerEl, 'transform')).toBe('');
        controller.position(frame({ x: 0.6, y: 0, scale: 1 }));
        expect(css(layerEl, 'transform')).toBe('translate3d(-0.5px, 0px, 0)');
    });

    it('缩放变化：重设锚点、容器平移归零，并按新比例重写可见标题', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        controller.position(frame({ x: 10, y: 0, scale: 1 }));
        const el = labelOf('a');

        controller.position(frame({ x: 10, y: 0, scale: 0.5 }));
        // 锚点换算：位移重新从容器自身算起
        expect(css(layer(), 'transform')).toBe('translate3d(0px, 0px, 0)');
        // 相机在世界 10、缩放 0.5：世界原点落在屏幕 500 - 10*0.5 = 495
        expect(css(el, 'left')).toBe('495px');
        expect(css(el, 'maxWidth')).toBe('204px');
        expect(css(el, 'bottom')).toBe('384px');
    });

    it('连续缩放中（moving=true 且在 ±20% 内）仅改容器 scale，停下后重设锚点', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        clearWrites(el);

        const movingFrame = { camera: { x: 0, y: 0, scale: 1.1 }, viewport: { width: 1000, height: 800 }, islands: [], moving: true } as unknown as FrameState;
        const rebasedMoving = controller.position(movingFrame);
        expect(rebasedMoving).toBe(false);
        expect(css(layer(), 'transform')).toContain('scale(1.1)');
        expect(css(el, 'left')).toBe('');

        const settledFrame = { camera: { x: 0, y: 0, scale: 1.1 }, viewport: { width: 1000, height: 800 }, islands: [], moving: false } as unknown as FrameState;
        const rebasedSettled = controller.position(settledFrame);
        expect(rebasedSettled).toBe(true);
        expect(css(layer(), 'transform')).toBe('translate3d(0px, 0px, 0)');
        expect(css(el, 'maxWidth')).toBe('449px');
    });

    it('间距（gap）变化同样重设锚点，并按新间距重写 bottom', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame(), { gap: 12 });
        const el = labelOf('a');
        expect(css(el, 'bottom')).toBe('356px');

        controller.position(frame(), { gap: 12.5 });
        expect(css(el, 'bottom')).toBe('356.5px');
    });

    it('视口外的标题隐藏且不写几何，进入视口的那一帧才补写静态坐标', () => {
        const { controller, labelOf } = setup();
        controller.render([island('near', 0, 0), island('far', 2000, 0)]);
        controller.position(frame());

        const far = labelOf('far');
        // 屏幕 x = 2500，远在缓冲外
        expect(css(far, 'visibility')).toBe('hidden');
        expect(css(far, 'left')).toBe('');

        // 相机移到世界 1600：世界 2000 落到屏幕 2000 - 1600 + 500 = 900，进入视口
        controller.position(frame({ x: 1600, y: 0, scale: 1 }));
        expect(css(far, 'visibility')).toBe('');
        // 静态坐标仍按原锚点写（left 750 = 世界 2000 - 锚点相机 0 + 500 是错的，
        // 这里应换算成相对锚点的屏幕坐标：2000 + (500 - 0) = 2500 - 1600 的容器位移）
        expect(css(far, 'left')).toBe('2500px');
        expect(css(layer(), 'transform')).toBe('translate3d(-1600px, 0px, 0)');
        // 两者叠加 = 900px，与相机位置一致
        expect(2500 - 1600).toBe(900);
    });

    it('高缩放下窄群岛按标题宽度上限判定左边界，不提前裁掉', () => {
        const { controller, labelOf } = setup();
        // 屏幕 x = -300、群岛只有 10px 宽；标题宽度上限 = 10 + 260*0.8 = 218
        controller.render([island('narrow', -800, 0, 10), island('gone', -900, 0, 10)]);
        controller.position(frame());
        // 左边界按 maxWidth 算：-300 + 218 > -160，还有一截标题能露出，要显示
        expect(css(labelOf('narrow'), 'visibility')).toBe('');
        expect(css(labelOf('narrow'), 'left')).toBe('-300px');
        // -400 + 218 < -160，整块都在缓冲外，才隐藏
        expect(css(labelOf('gone'), 'visibility')).toBe('hidden');
    });

    it('缓冲带内的标题仍然参与定位，移出后只切一次 visibility', () => {
        const { controller, labelOf } = setup();
        // 屏幕 x = -100：在 160px 缓冲内，应定位
        controller.render([island('edge', -600, 0)]);
        controller.position(frame());
        expect(css(labelOf('edge'), 'visibility')).toBe('');
        expect(css(labelOf('edge'), 'left')).toBe('-100px');

        // 相机右移 3000px 后它落到屏幕 -3100，移出缓冲
        controller.position(frame({ x: 3000, y: 0, scale: 1 }));
        expect(css(labelOf('edge'), 'visibility')).toBe('hidden');
    });
});

describe('分组标题层：脏检查与锚点重置', () => {
    it('相机没动时不重复写容器或子标题', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const layerEl = layer();
        const el = labelOf('a');
        clearWrites(layerEl);
        clearWrites(el);

        controller.position(frame());
        expect(css(layerEl, 'transform')).toBe('');
        expect(css(el, 'left')).toBe('');
        expect(css(el, 'bottom')).toBe('');
        expect(css(el, 'maxWidth')).toBe('');
    });

    it('invalidate() 后下一帧重建锚点并重写全部可见标题', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        controller.position(frame({ x: 10, y: 0, scale: 1 }));
        const el = labelOf('a');
        const layerEl = layer();
        clearWrites(el);
        clearWrites(layerEl);

        controller.invalidate();
        controller.position(frame({ x: 10, y: 0, scale: 1 }));
        expect(css(layerEl, 'transform')).toBe('translate3d(0px, 0px, 0)');
        expect(css(el, 'left')).toBe('490px');
        expect(css(el, 'bottom')).toBe('356px');
        expect(css(el, 'maxWidth')).toBe('408px');
    });

    it('render() / clear() 重置锚点与容器平移', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        controller.position(frame({ x: 40, y: 0, scale: 1 }));
        expect(css(layer(), 'transform')).toBe('translate3d(-40px, 0px, 0)');

        controller.render([island('b', 300, 0)]);
        // 重建后容器归零，新标题按新锚点写坐标
        expect(css(layer(), 'transform')).toBe('translate3d(0px, 0px, 0)');
        controller.position(frame({ x: 40, y: 0, scale: 1 }));
        expect(css(labelOf('b'), 'left')).toBe('760px');

        controller.clear();
        expect(css(layer(), 'transform')).toBe('translate3d(0px, 0px, 0)');
        expect(controller.count()).toBe(0);
    });
});

describe('分组标题层：结构、tooltip 与清理', () => {
    it('render() 不为每个排序按钮预建 tippy', () => {
        const { controller } = setup();
        controller.render([island('a', 0, 0), island('b', 400, 0), island('c', 800, 0)]);
        expect(createTippyMock).not.toHaveBeenCalled();
    });

    it('标题结构保持两行（名称 + 张数），日期分组带长短两种写法', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        const el = labelOf('a');
        expect(el.querySelector('.canvas-island-name-long')?.textContent).toBe('2026 年 12 月');
        expect(el.querySelector('.canvas-island-name-short')?.textContent).toBe('26.12');
        expect(el.querySelector('.canvas-island-count')?.textContent).toBe('12 张');
        expect(el.querySelector('.canvas-island-sort')?.getAttribute('aria-label')).toContain('最新优先');
    });

    it('首次悬停排序按钮才创建 tooltip，之后复用同一实例', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        const sort = labelOf('a').querySelector<HTMLElement>('.canvas-island-sort') as HTMLElement;

        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(createTippyMock).toHaveBeenCalledTimes(1);
        expect(tipMock.setContent).toHaveBeenCalledWith('当前最新优先，点击切换为最早优先');
        expect(tipMock.show).toHaveBeenCalledTimes(1);

        sort.dispatchEvent(new window.Event('pointerout', { bubbles: true }));
        expect(tipMock.hide).toHaveBeenCalledTimes(1);

        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(createTippyMock).toHaveBeenCalledTimes(1);
        expect(tipMock.show).toHaveBeenCalledTimes(2);
    });

    it('同一按钮重复 pointerover 不会重复 show', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        const sort = labelOf('a').querySelector<HTMLElement>('.canvas-island-sort') as HTMLElement;
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(tipMock.show).toHaveBeenCalledTimes(1);
    });

    it('指针在按钮内部换到 svg 上不算离开，移到按钮外才收起', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        const sort = labelOf('a').querySelector<HTMLElement>('.canvas-island-sort') as HTMLElement;
        const svg = sort.querySelector('svg') as Node;
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(tipMock.show).toHaveBeenCalledTimes(1);

        const inside = new window.Event('pointerout', { bubbles: true });
        Object.defineProperty(inside, 'relatedTarget', { value: svg });
        sort.dispatchEvent(inside);
        expect(tipMock.hide).not.toHaveBeenCalled();

        const outside = new window.Event('pointerout', { bubbles: true });
        Object.defineProperty(outside, 'relatedTarget', { value: document.body });
        sort.dispatchEvent(outside);
        expect(tipMock.hide).toHaveBeenCalledTimes(1);
    });

    it('hideTooltip() 供档位切换时主动收起浮层', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        const sort = labelOf('a').querySelector<HTMLElement>('.canvas-island-sort') as HTMLElement;
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(tipMock.show).toHaveBeenCalledTimes(1);

        controller.hideTooltip();
        expect(tipMock.hide).toHaveBeenCalledTimes(1);
        // 收起后再悬停同一按钮要能重新弹出
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(tipMock.show).toHaveBeenCalledTimes(2);
    });

    it('标题被移出视口时收起 tooltip', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const sort = labelOf('a').querySelector<HTMLElement>('.canvas-island-sort') as HTMLElement;
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        expect(tipMock.show).toHaveBeenCalledTimes(1);

        controller.position(frame({ x: 3000, y: 0, scale: 1 }));
        expect(tipMock.hide).toHaveBeenCalledTimes(1);
    });

    it('clear() 清空标题并销毁 tooltip', () => {
        const { controller, layer, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        const sort = labelOf('a').querySelector<HTMLElement>('.canvas-island-sort') as HTMLElement;
        sort.dispatchEvent(new window.Event('pointerover', { bubbles: true }));

        controller.clear();
        expect(layer.childNodes.length).toBe(0);
        expect(controller.count()).toBe(0);
        expect(tipMock.destroy).toHaveBeenCalled();
    });

    it('点击标题与张数都触发聚焦分组，点击排序切换顺序', () => {
        const { controller, labelOf, focusIsland, onSortToggle } = setup();
        controller.render([island('a', 0, 0)]);
        const el = labelOf('a');
        (el.querySelector('.canvas-island-focus') as HTMLElement).dispatchEvent(
            new window.Event('click', { bubbles: true })
        );
        (el.querySelector('.canvas-island-sub') as HTMLElement).dispatchEvent(
            new window.Event('click', { bubbles: true })
        );
        (el.querySelector('.canvas-island-sort') as HTMLElement).dispatchEvent(
            new window.Event('click', { bubbles: true })
        );
        expect(focusIsland).toHaveBeenCalledTimes(2);
        expect(focusIsland).toHaveBeenCalledWith('a');
        expect(onSortToggle).toHaveBeenCalledTimes(1);
    });
});
