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
    el.style.fontSize = '';
};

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
    return { layer, controller, focusIsland, onSortToggle, labelOf };
};

beforeEach(() => {
    document.body.replaceChildren();
    createTippyMock.mockClear();
    Object.values(tipMock).forEach((fn) => (fn as ReturnType<typeof vi.fn>).mockClear());
});

describe('分组标题层：定位', () => {
    it('用 translate3d 定位并把标题抬到标题带上方，不再写 left/top', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());

        const el = labelOf('a');
        expect(css(el, 'left')).toBe('');
        expect(css(el, 'top')).toBe('');
        // 视口中心 (500, 400) + 标题带 56px；向上抬自身高度再留 12px 间距
        expect(css(el, 'transform')).toBe('translate3d(500px, 456px, 0) translateY(calc(-100% - 12px))');
        // 宽度上限 = 格宽 + 行间距 80%
        expect(css(el, 'maxWidth')).toBe('408px');
        expect(css(el, 'visibility')).toBe('');
    });

    it('间距按 0.5px 量化后写进 transform', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame(), { gap: 12.3 });
        expect(css(labelOf('a'), 'transform')).toContain('calc(-100% - 12.5px)');
    });

    it('视口外（含缓冲）的标题隐藏且不写几何', () => {
        const { controller, labelOf } = setup();
        controller.render([island('near', 0, 0), island('far', -5000, 0)]);
        controller.position(frame());

        const far = labelOf('far');
        expect(css(far, 'visibility')).toBe('hidden');
        expect(css(far, 'transform')).toBe('');

        const near = labelOf('near');
        expect(css(near, 'visibility')).toBe('');
        expect(css(near, 'transform')).not.toBe('');
    });

    it('高缩放下窄群岛按标题宽度上限判定左边界，不提前裁掉', () => {
        const { controller, labelOf } = setup();
        // 屏幕 x = -300、群岛只有 10px 宽；标题宽度上限 = 10 + 260*0.8 = 218
        controller.render([island('narrow', -800, 0, 10), island('gone', -900, 0, 10)]);
        controller.position(frame());
        // 左边界按 maxWidth 算：-300 + 218 > -160，还有一截标题能露出，要显示
        expect(css(labelOf('narrow'), 'visibility')).toBe('');
        expect(css(labelOf('narrow'), 'transform')).not.toBe('');
        // -400 + 218 < -160，整块都在缓冲外，才隐藏
        expect(css(labelOf('gone'), 'visibility')).toBe('hidden');
    });

    it('缓冲带内的标题仍然参与定位，移出后只切一次 visibility', () => {
        const { controller, labelOf } = setup();
        // 屏幕 x = -100：在 160px 缓冲内，应定位
        controller.render([island('edge', -600, 0)]);
        controller.position(frame());
        expect(css(labelOf('edge'), 'visibility')).toBe('');
        expect(css(labelOf('edge'), 'transform')).not.toBe('');

        // 相机右移 3000px 后它落到屏幕 -3100，移出缓冲
        controller.position(frame({ x: 3000, y: 0, scale: 1 }));
        expect(css(labelOf('edge'), 'visibility')).toBe('hidden');
    });
});

describe('分组标题层：脏检查', () => {
    it('相机没动时不重复写 transform / max-width', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        const first = css(el, 'transform');

        clearWrites(el);
        controller.position(frame());
        expect(css(el, 'transform')).toBe('');
        expect(css(el, 'maxWidth')).toBe('');
        // 首次确实写过坐标
        expect(first).toContain('translate3d(500px, 456px, 0)');
    });

    it('纯平移只改坐标，绝不重复写 max-width', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        clearWrites(el);

        controller.position(frame({ x: 10, y: 0, scale: 1 }));
        expect(css(el, 'transform')).toBe('translate3d(490px, 456px, 0) translateY(calc(-100% - 12px))');
        expect(css(el, 'maxWidth')).toBe('');
    });

    it('坐标按 0.5px 量化：亚像素平移不写 DOM，跨过半像素才写', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        clearWrites(el);

        controller.position(frame({ x: 0.2, y: 0, scale: 1 }));
        expect(css(el, 'transform')).toBe('');
        controller.position(frame({ x: 0.6, y: 0, scale: 1 }));
        expect(css(el, 'transform')).toBe('translate3d(499.5px, 456px, 0) translateY(calc(-100% - 12px))');
    });

    it('缩放变化会补写 max-width', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        clearWrites(el);

        controller.position(frame({ x: 0, y: 0, scale: 0.5 }));
        expect(css(el, 'maxWidth')).toBe('204px');
    });

    it('invalidate() 强制下一次重写全部可见标题（隐藏后恢复用）', () => {
        const { controller, labelOf } = setup();
        controller.render([island('a', 0, 0)]);
        controller.position(frame());
        const el = labelOf('a');
        clearWrites(el);

        controller.invalidate();
        controller.position(frame());
        expect(css(el, 'transform')).toBe('translate3d(500px, 456px, 0) translateY(calc(-100% - 12px))');
        expect(css(el, 'maxWidth')).toBe('408px');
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
