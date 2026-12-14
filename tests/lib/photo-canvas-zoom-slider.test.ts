import { beforeAll, describe, expect, it } from 'vitest';

import {
    ZOOM_STEP_FACTOR,
    clampScale,
    createZoomSlider,
    pointerRatio,
    pointerRatioX,
    ratioToScale,
    scaleToPercent,
    scaleToRatio,
    steppedScale
} from '../../src/lib/client/photo-canvas/zoom-slider';

/** 引擎实测常见的上下限区间（0.4x ~ 4x） */
const LIMITS = { min: 0.4, max: 4 };

describe('竖向缩放条：比例 ↔ 轨道占比', () => {
    it('最小缩放落在底部（0），最大缩放落在顶部（1）', () => {
        expect(scaleToRatio(0.4, LIMITS)).toBe(0);
        expect(scaleToRatio(4, LIMITS)).toBe(1);
    });

    it('中间比例线性对分（上大下小）', () => {
        expect(scaleToRatio(2.2, LIMITS)).toBeCloseTo(0.5, 10);
        expect(scaleToRatio(1, LIMITS)).toBeCloseTo((1 - 0.4) / 3.6, 10);
    });

    it('超出上下限的比例夹在两端，不会把滑点推出轨道', () => {
        expect(scaleToRatio(0.01, LIMITS)).toBe(0);
        expect(scaleToRatio(99, LIMITS)).toBe(1);
    });

    it('占比反算回比例：0 = 最小、1 = 最大、0.5 = 中位', () => {
        expect(ratioToScale(0, LIMITS)).toBeCloseTo(0.4, 10);
        expect(ratioToScale(1, LIMITS)).toBeCloseTo(4, 10);
        expect(ratioToScale(0.5, LIMITS)).toBeCloseTo(2.2, 10);
    });

    it('占比越界同样夹紧', () => {
        expect(ratioToScale(-3, LIMITS)).toBeCloseTo(0.4, 10);
        expect(ratioToScale(7, LIMITS)).toBeCloseTo(4, 10);
    });

    it('比例 → 占比 → 比例 往返无损', () => {
        for (const scale of [0.4, 0.55, 1, 1.35, 2.7, 4]) {
            expect(ratioToScale(scaleToRatio(scale, LIMITS), LIMITS)).toBeCloseTo(scale, 10);
        }
    });

    it('上下限重合（无缩放区间）时占比固定为 0，不产生除零', () => {
        const flat = { min: 1, max: 1 };
        expect(scaleToRatio(1, flat)).toBe(0);
        expect(ratioToScale(0.8, flat)).toBe(1);
    });
});

describe('竖向缩放条：百分比与区间夹紧', () => {
    it('百分比四舍五入到整数', () => {
        expect(scaleToPercent(1, LIMITS)).toBe(100);
        expect(scaleToPercent(1.234, LIMITS)).toBe(123);
        expect(scaleToPercent(0.4, LIMITS)).toBe(40);
        expect(scaleToPercent(4, LIMITS)).toBe(400);
    });

    it('百分比按上下限夹紧，非法比例退回下限', () => {
        expect(scaleToPercent(0.01, LIMITS)).toBe(40);
        expect(scaleToPercent(20, LIMITS)).toBe(400);
        expect(scaleToPercent(Number.NaN, LIMITS)).toBe(40);
        expect(clampScale(Number.NaN, LIMITS)).toBe(0.4);
    });
});

describe('竖向缩放条：指针位置换算', () => {
    const rect = { top: 100, height: 120 };

    it('轨道顶端 = 1、底端 = 0、中点 = 0.5', () => {
        expect(pointerRatio(100, rect)).toBe(1);
        expect(pointerRatio(220, rect)).toBe(0);
        expect(pointerRatio(160, rect)).toBeCloseTo(0.5, 10);
    });

    it('inset 收窄可拖动区间：顶端 inset 处才是 1', () => {
        // 滑点半径 6.5px：圆心在 106.5 时已到顶
        expect(pointerRatio(106.5, rect, 6.5)).toBe(1);
        expect(pointerRatio(213.5, rect, 6.5)).toBe(0);
        expect(pointerRatio(160, rect, 6.5)).toBeCloseTo(0.5, 10);
    });

    it('手指越出轨道两端时夹在 0~1', () => {
        expect(pointerRatio(-50, rect)).toBe(1);
        expect(pointerRatio(9999, rect)).toBe(0);
    });

    it('轨道高度不足 inset 两倍时返回 0，不出现负区间', () => {
        expect(pointerRatio(110, { top: 100, height: 10 }, 8)).toBe(0);
        expect(pointerRatio(110, { top: 100, height: 0 })).toBe(0);
    });
});

describe('竖向缩放条：步进', () => {
    it('放大乘、缩小除同一个倍率', () => {
        expect(steppedScale(1, 1, LIMITS)).toBeCloseTo(ZOOM_STEP_FACTOR, 10);
        expect(steppedScale(1, -1, LIMITS)).toBeCloseTo(1 / ZOOM_STEP_FACTOR, 10);
        expect(steppedScale(2, 1, LIMITS, 1.5)).toBeCloseTo(3, 10);
    });

    it('步进到顶/到底后停在边界，不会越界', () => {
        expect(steppedScale(3.9, 1, LIMITS)).toBe(4);
        expect(steppedScale(0.5, -1, LIMITS)).toBeCloseTo(0.4, 10);
        expect(steppedScale(0.4, -1, LIMITS)).toBe(0.4);
        expect(steppedScale(0.4, 1, LIMITS)).toBeCloseTo(0.5, 10);
    });

    it('倍率非法时保持当前比例', () => {
        expect(steppedScale(1, 1, LIMITS, 1)).toBe(1);
        expect(steppedScale(1, 1, LIMITS, 0)).toBe(1);
    });
});

describe('竖向缩放条：指针/键盘控制器', () => {
    type Handler = (event: Record<string, unknown>) => void;
    const listeners = new Map<string, Handler>();

    const makeTrack = () => {
        const props = new Map<string, string>();
        const attrs = new Map<string, string>();
        return {
            props,
            attrs,
            node: {
                addEventListener: (type: string, fn: Handler) => listeners.set(type, fn),
                getBoundingClientRect: () => ({ top: 100, height: 120, bottom: 220, left: 0, width: 33 }),
                style: { setProperty: (name: string, value: string) => props.set(name, value) },
                setAttribute: (name: string, value: string) => attrs.set(name, value),
                getAttribute: (name: string) => attrs.get(name) ?? null,
                focus: () => {},
                setPointerCapture: () => {},
                releasePointerCapture: () => {}
            }
        };
    };

    const fire = (type: string, event: Record<string, unknown>) => {
        const fn = listeners.get(type);
        expect(fn, `没有注册 ${type} 监听`).toBeTruthy();
        fn?.({
            preventDefault: () => {},
            stopPropagation: () => {},
            button: 0,
            pointerType: 'touch',
            pointerId: 7,
            ...event
        });
    };

    const setup = (limits = { min: 0.4, max: 4 }, scale = 1, zoomable = true) => {
        listeners.clear();
        const track = makeTrack();
        const root = {
            addEventListener: (type: string, fn: Handler) => listeners.set(`root:${type}`, fn)
        };
        const calls: number[] = [];
        const slider = createZoomSlider({
            root: root as unknown as HTMLElement,
            track: track.node as unknown as HTMLElement,
            zoomable: () => zoomable,
            getLimits: () => limits,
            getScale: () => scale,
            zoomBy: (factor) => calls.push(factor)
        });
        slider.attach(new AbortController().signal);
        return { slider, track, calls, limits };
    };

    beforeAll(() => {
        // 控制器读取轨道上的 --zoom-thumb；node 环境里给个最小 stub
        (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = () => ({
            getPropertyValue: () => '13px'
        });
    });

    it('点击轨道中部直接定位到对应比例（顶部最大、底部最小）', () => {
        const { track, calls } = setup();
        // clientY 160 是轨道 100..220 的中点 → 比例 2.2，当前 1 → 倍率 2.2
        fire('pointerdown', { clientY: 160 });
        expect(calls[0]).toBeCloseTo(2.2, 6);
        expect(track.props.get('--zoom-ratio')).toBe('0.5000');
        expect(track.attrs.get('aria-valuenow')).toBe('220');
    });

    it('拖动期间帧同步不回写位置，松手后才回到真实比例', () => {
        const { slider, track, calls } = setup();
        fire('pointerdown', { clientY: 140 });
        const ratioAfterDown = track.props.get('--zoom-ratio');
        slider.sync(1, { min: 0.4, max: 4 });
        expect(track.props.get('--zoom-ratio')).toBe(ratioAfterDown);
        fire('pointermove', { clientY: 200 });
        expect(calls.length).toBe(2);
        // 帧回调里的旧比例还没跟上，第二次移动必须基于手指上一次落点算倍率
        expect(calls[0]).toBeCloseTo(ratioToScale(pointerRatio(140, { top: 100, height: 120 }, 6.5), { min: 0.4, max: 4 }), 6);
        expect(calls[1]).toBeCloseTo(
            ratioToScale(pointerRatio(200, { top: 100, height: 120 }, 6.5), { min: 0.4, max: 4 }) /
                ratioToScale(pointerRatio(140, { top: 100, height: 120 }, 6.5), { min: 0.4, max: 4 }),
            6
        );
        fire('pointerup', {});
        expect(slider.isActive()).toBe(false);
        slider.sync(1, { min: 0.4, max: 4 });
        expect(Number(track.props.get('--zoom-ratio'))).toBeCloseTo((1 - 0.4) / 3.6, 4);
        expect(track.attrs.get('aria-valuenow')).toBe('100');
    });

    it('上下方向键按倍率步进，且吃掉按键避免画布平移', () => {
        const { calls, track, slider } = setup();
        // 上下限由帧同步写入 aria，先同步一帧
        slider.sync(1, { min: 0.4, max: 4 });
        let prevented = 0;
        const key = (k: string) =>
            fire('keydown', { key: k, preventDefault: () => (prevented += 1) });
        key('ArrowUp');
        expect(calls[0]).toBeCloseTo(ZOOM_STEP_FACTOR, 10);
        key('ArrowDown');
        expect(calls[1]).toBeCloseTo(1 / ZOOM_STEP_FACTOR, 10);
        expect(prevented).toBe(2);
        expect(track.attrs.get('aria-valuemin')).toBe('40');
        expect(track.attrs.get('aria-valuemax')).toBe('400');
    });

    it('Home / End 直达上下限', () => {
        const { calls } = setup();
        fire('keydown', { key: 'End' });
        expect(calls[0]).toBeCloseTo(4, 6);
        fire('keydown', { key: 'Home' });
        expect(calls[1]).toBeCloseTo(0.4, 6);
    });

    it('照片墙/降级态（zoomable=false）下不响应拖动与按键', () => {
        const { calls, track } = setup({ min: 0.4, max: 4 }, 1, false);
        fire('pointerdown', { clientY: 160 });
        fire('keydown', { key: 'ArrowUp' });
        expect(calls).toEqual([]);
        expect(track.props.size).toBe(0);
    });

    it('在容器上拦住触摸与滚轮，不让画布抢手势', () => {
        setup();
        let stopped = 0;
        const stop = { stopPropagation: () => (stopped += 1) };
        listeners.get('root:touchstart')?.(stop as unknown as Record<string, unknown>);
        listeners.get('root:wheel')?.(stop as unknown as Record<string, unknown>);
        expect(stopped).toBe(2);
    });
});

describe('横向缩放拨轮（灯箱复用）：指针换算与联动', () => {
    it('pointerRatioX：左端 = 0、右端 = 1、中点 = 0.5，inset 夹紧两端', () => {
        const rect = { left: 200, width: 120 };
        expect(pointerRatioX(200, rect)).toBe(0);
        expect(pointerRatioX(320, rect)).toBe(1);
        expect(pointerRatioX(260, rect)).toBeCloseTo(0.5, 10);
        expect(pointerRatioX(204.5, rect, 4.5)).toBe(0);
        expect(pointerRatioX(315.5, rect, 4.5)).toBe(1);
        expect(pointerRatioX(999, rect, 4.5)).toBe(1);
        expect(pointerRatioX(-50, rect, 4.5)).toBe(0);
    });

    it('horizontal 模式下拖动按 clientX 缩放，外部 sync 实时回写比率', () => {
        const listeners = new Map<string, (event: Record<string, unknown>) => void>();
        const props = new Map<string, string>();
        const attrs = new Map<string, string>();
        const readout = { textContent: '' };
        let scale = 1;
        const track = {
            addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) => listeners.set(type, fn),
            getBoundingClientRect: () => ({ left: 100, width: 100, top: 0, height: 30, right: 200, bottom: 30 }),
            style: { setProperty: (name: string, value: string) => props.set(name, value) },
            setAttribute: (name: string, value: string) => attrs.set(name, value),
            focus: () => {},
            setPointerCapture: () => {},
            releasePointerCapture: () => {}
        };
        const root = {
            addEventListener: () => {},
            querySelector: () => readout,
            classList: { add: () => {}, remove: () => {} }
        };
        (globalThis as Record<string, unknown>).getComputedStyle = () => ({ getPropertyValue: () => '0px' });
        const slider = createZoomSlider({
            root: root as unknown as HTMLElement,
            track: track as unknown as HTMLElement,
            orientation: 'horizontal',
            zoomable: () => true,
            getLimits: () => ({ min: 1, max: 5 }),
            getScale: () => scale,
            zoomBy: (factor) => {
                scale *= factor;
            }
        });
        const ac = new AbortController();
        slider.attach(ac.signal);

        // 拖到横向中点（clientX = 150 -> ratio = 0.5 -> scale = 3）
        listeners.get('pointerdown')?.({
            preventDefault: () => {},
            stopPropagation: () => {},
            button: 0,
            pointerType: 'mouse',
            pointerId: 1,
            clientX: 150,
            clientY: 15
        });
        expect(scale).toBeCloseTo(3, 6);
        expect(props.get('--zoom-ratio')).toBe('0.5000');
        expect(readout.textContent).toBe('300%');
        listeners.get('pointerup')?.({});

        // 外部双指/滚轮缩放到 200%，sync 回写 0.25
        slider.sync(2, { min: 1, max: 5 });
        expect(props.get('--zoom-ratio')).toBe('0.2500');
        expect(attrs.get('aria-valuenow')).toBe('200');
        expect(readout.textContent).toBe('200%');
        ac.abort();
    });
});
