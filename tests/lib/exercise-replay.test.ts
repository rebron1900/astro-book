import { describe, expect, it, vi } from 'vitest';
import {
    ReplayMachine,
    buildReplayRouteData,
    cumulativeDistances,
    pointAtDistance,
    replayCameraTarget,
    replayDurationMs,
    stepBearing,
    type ReplayRenderFrame,
    type ReplayScheduler
} from '../../src/lib/client/exercise-map/replay';
import {
    baseLayerFilter,
    boundsForRouteIds,
    contextRouteIds,
    focusLayerFilter,
    hoverLayerFilter,
    routeIdsInScope,
    scopeHitsPrivacyCity
} from '../../src/lib/client/exercise-map/filters';
import type { RouteData } from '../../src/lib/client/exercise-map/types';
import type { ExerciseRecord } from '../../src/lib/exercise';

/** 手动可控的帧 / 计时器调度器：精确验证 RAF 与 timeout 的清理 */
class ManualScheduler implements ReplayScheduler {
    nowValue = 0;
    frames = new Map<number, (now: number) => void>();
    timers = new Map<number, { due: number; cb: () => void }>();
    private seq = 1;

    now = () => this.nowValue;
    requestFrame = (cb: (now: number) => void) => {
        const id = this.seq++;
        this.frames.set(id, cb);
        return id;
    };
    cancelFrame = (id: number) => {
        this.frames.delete(id);
    };
    setTimer = (cb: () => void, ms: number) => {
        const id = this.seq++;
        this.timers.set(id, { due: this.nowValue + ms, cb });
        return id as unknown as ReturnType<typeof setTimeout>;
    };
    clearTimer = (timer: ReturnType<typeof setTimeout>) => {
        this.timers.delete(timer as unknown as number);
    };

    stepFrame(dtMs: number): void {
        this.nowValue += dtMs;
        const batch = [...this.frames.values()];
        this.frames.clear();
        for (const cb of batch) cb(this.nowValue);
    }

    fireDueTimers(): void {
        for (const [id, timer] of [...this.timers.entries()]) {
            if (timer.due <= this.nowValue) {
                this.timers.delete(id);
                timer.cb();
            }
        }
    }
}

function createHarness(prepareResult = true) {
    const scheduler = new ManualScheduler();
    const frames: ReplayRenderFrame[] = [];
    const activeChanges: boolean[] = [];
    const playbackChanges: boolean[] = [];
    const progressValues: number[] = [];
    const settled: boolean[] = [];
    const machine = new ReplayMachine(
        {
            onPrepare: vi.fn(() => prepareResult),
            onRender: (f) => frames.push(f),
            onActiveChange: (a) => activeChanges.push(a),
            onPlaybackChange: (p) => playbackChanges.push(p),
            onProgress: (p) => progressValues.push(p),
            onSettled: (restore) => settled.push(restore)
        },
        scheduler
    );
    return { scheduler, machine, frames, activeChanges, playbackChanges, progressValues, settled };
}

describe('ReplayMachine 显式重播状态机', () => {
    it('完整流转 idle → playing → paused → playing → finished → idle，并清理 RAF 与计时器', () => {
        const h = createHarness();
        expect(h.machine.state).toBe('idle');
        expect(h.machine.isActive).toBe(false);

        expect(h.machine.start(1000)).toBe(true);
        expect(h.machine.state).toBe('playing');
        expect(h.activeChanges).toEqual([true]);
        expect(h.playbackChanges).toEqual([true]);
        expect(h.scheduler.frames.size).toBe(1);

        // 播放一半
        h.scheduler.stepFrame(500);
        expect(h.machine.progress).toBeCloseTo(0.5);
        expect(h.machine.state).toBe('playing');

        // 暂停后进度冻结、无残留 RAF
        h.machine.pause();
        expect(h.machine.state).toBe('paused');
        expect(h.machine.isPlaying).toBe(false);
        expect(h.scheduler.frames.size).toBe(0);
        expect(h.playbackChanges).toEqual([true, false]);
        h.scheduler.stepFrame(400);
        expect(h.machine.progress).toBeCloseTo(0.5);

        // seek 后恢复播放并自然播完，进入 finished 停留
        h.machine.resume();
        expect(h.machine.state).toBe('playing');
        h.machine.seek(0.8);
        expect(h.machine.state).toBe('paused');
        expect(h.machine.progress).toBeCloseTo(0.8);
        expect(h.progressValues.at(-1)).toBe(0.8);

        h.machine.resume();
        h.scheduler.stepFrame(250); // 0.8 + 0.25 = 1.05 → 播完
        expect(h.machine.state).toBe('finished');
        expect(h.machine.isActive).toBe(true);
        expect(h.scheduler.frames.size).toBe(0);
        expect(h.scheduler.timers.size).toBe(1);
        expect(h.progressValues.at(-1)).toBe(1);

        h.scheduler.nowValue += 600;
        h.scheduler.fireDueTimers();
        expect(h.machine.state).toBe('idle');
        expect(h.machine.isActive).toBe(false);
        expect(h.settled).toEqual([true]);
        expect(h.activeChanges).toEqual([true, false]);
        expect(h.scheduler.timers.size).toBe(0);
        expect(h.scheduler.frames.size).toBe(0);
    });

    it('播完后停留窗口内 resume 从头重播；手动 stop(false) 不恢复镜头并清空全部句柄', () => {
        const h = createHarness();
        h.machine.start(4000);
        h.machine.seek(1);
        expect(h.machine.state).toBe('paused');
        h.machine.resume();
        expect(h.machine.state).toBe('playing');
        expect(h.machine.progress).toBe(0);
        expect(h.frames.at(-1)?.resetBearing).toBe(true);

        h.machine.stop(false);
        expect(h.machine.state).toBe('idle');
        expect(h.settled).toEqual([false]);
        expect(h.scheduler.frames.size).toBe(0);
        expect(h.scheduler.timers.size).toBe(0);
        expect(h.playbackChanges.at(-1)).toBe(false);
    });

    it('减少动态效果（duration=0）直接进入 finished，950ms 后以 restoreCamera=false 收尾', () => {
        const h = createHarness();
        expect(h.machine.start(0)).toBe(true);
        expect(h.machine.state).toBe('finished');
        expect(h.frames[0]).toMatchObject({ progress: 1, intro: 1 });
        expect(h.progressValues.at(-1)).toBe(1);
        expect(h.scheduler.frames.size).toBe(0);

        h.scheduler.nowValue += 1000;
        h.scheduler.fireDueTimers();
        expect(h.machine.state).toBe('idle');
        expect(h.settled).toEqual([false]);
    });

    it('onPrepare 失败或 dispose 后不会启动播放，dispose 清理所有 RAF/计时器且不再发事件', () => {
        const failed = createHarness(false);
        expect(failed.machine.start(1000)).toBe(false);
        expect(failed.machine.state).toBe('idle');
        expect(failed.activeChanges).toEqual([]);
        expect(failed.scheduler.frames.size).toBe(0);

        const h = createHarness();
        h.machine.start(1000);
        const eventCount = h.frames.length;
        h.machine.dispose();
        expect(h.machine.state).toBe('idle');
        expect(h.scheduler.frames.size).toBe(0);
        expect(h.scheduler.timers.size).toBe(0);
        h.scheduler.stepFrame(2000);
        h.scheduler.fireDueTimers();
        expect(h.frames.length).toBe(eventCount);
        expect(h.machine.start(1000)).toBe(false);
    });
});

describe('重播轨迹与镜头纯函数', () => {
    it('累计距离、二分插值与边界钳制', () => {
        const coords: Array<[number, number]> = [
            [104, 30],
            [104, 30.01],
            [104, 30.02]
        ];
        const cumulative = cumulativeDistances(coords);
        expect(cumulative[0]).toBe(0);
        expect(cumulative[2]).toBeGreaterThan(cumulative[1]);
        expect(pointAtDistance(coords, cumulative, cumulative[2], 0)).toEqual([104, 30]);
        expect(pointAtDistance(coords, cumulative, cumulative[2], cumulative[2] * 10)).toEqual([104, 30.02]);
        const mid = pointAtDistance(coords, cumulative, cumulative[2], cumulative[2] / 2)!;
        expect(mid[1]).toBeCloseTo(30.01, 4);
        expect(pointAtDistance([], [], 0, 10)).toBeNull();
    });

    it('buildReplayRouteData 拒绝退化轨迹并生成对齐的镜头平滑数组与时长', () => {
        expect(buildReplayRouteData([[104, 30]], '#f00')).toBeNull();
        expect(
            buildReplayRouteData(
                [
                    [104, 30],
                    [104, 30]
                ],
                '#f00'
            )
        ).toBeNull();
        const route = buildReplayRouteData(
            [
                [104, 30],
                [104.01, 30.01],
                [104.02, 30.02],
                [104.03, 30.03],
                [104.04, 30.04]
            ],
            '#0f0'
        )!;
        expect(route).not.toBeNull();
        expect(route.cameraCoordinates).toHaveLength(route.coordinates.length);
        expect(route.cameraTotal).toBeGreaterThan(0);
        expect(replayDurationMs(1000, true)).toBe(4000);
        expect(replayDurationMs(100000, true)).toBe(14000);
        expect(replayDurationMs(8000, false)).toBe(0);

        const target = replayCameraTarget(route, 0.5, null, 16.7);
        expect(target).not.toBeNull();
        expect(target!.zoom).toBeGreaterThan(10);
        expect(Number.isFinite(target!.bearing)).toBe(true);
    });

    it('stepBearing 处理首帧、微小抖动过滤、跨 0 度最短路径与单帧最大转角', () => {
        expect(stepBearing(null, 370, 16.7)).toBe(10);
        expect(stepBearing(100, 100.1, 16.7)).toBe(100);
        const crossZero = stepBearing(359, 1, 16.7);
        expect(crossZero).toBeGreaterThan(359);
        const capped = stepBearing(0, 90, 16.7);
        expect(Math.abs(capped - 0)).toBeLessThanOrEqual(0.51);
    });
});

describe('运动范围过滤与隐私范围纯函数', () => {
    const records = [
        { id: 'r1', month: '2026-05', year: 2026, date: '2026-05-01' },
        { id: 'r2', month: '2026-05', year: 2026, date: '2026-05-03' },
        { id: 'r3', month: '2026-04', year: 2026, date: '2026-04-02' },
        { id: 'r4', month: '2026-04', year: 2026, date: '2026-04-05' }
    ] as ExerciseRecord[];
    const data = {
        ids: new Set(['r1', 'r2', 'r3']),
        bounds: new Map([
            [
                'r1',
                [
                    [104.61, 29.31],
                    [104.62, 29.32]
                ]
            ],
            [
                'r3',
                [
                    [104.0, 30.0],
                    [104.01, 30.01]
                ]
            ]
        ])
    } as unknown as RouteData;

    it('scope ids / 上下文回退 / 滤镜表达式 / 包围盒合并', () => {
        expect(routeIdsInScope({ kind: 'month', year: 2026, month: 5 }, records, data)).toEqual(['r1', 'r2']);
        expect(contextRouteIds({ kind: 'record', id: 'missing' }, records, data)).toEqual([]); // 未知记录 → 无月份回退
        expect(contextRouteIds({ kind: 'record', id: 'r4' }, records, data)).toEqual(['r3']); // r4 无轨迹 → 回退到同月 r3
        expect(contextRouteIds({ kind: 'record', id: 'r3' }, records, data)).toEqual(['r3']);
        expect(contextRouteIds({ kind: 'day', date: '2026-05-02' }, records, data)).toEqual(['r1', 'r2']);
        expect(baseLayerFilter({ kind: 'record', id: 'r1' }, records)).toEqual(['==', ['get', 'month'], '2026-05']);
        expect(baseLayerFilter({ kind: 'all' }, records)).toBeNull();
        expect(focusLayerFilter(['r1'])).toEqual(['in', ['get', 'id'], ['literal', ['r1']]]);
        expect(hoverLayerFilter(null)).toEqual(['==', ['get', 'id'], '__ex-map-no-route__']);
        expect(boundsForRouteIds(['r1'], data.bounds)).toEqual([
            [104.61, 29.31],
            [104.62, 29.32]
        ]);
        expect(boundsForRouteIds(['none'], data.bounds)).toBeNull();
    });

    it('隐私城市命中检测按轨迹包围盒判断（自贡市边界内命中）', () => {
        expect(scopeHitsPrivacyCity({ kind: 'record', id: 'r1' }, records, data.bounds)).toBe(true);
        expect(scopeHitsPrivacyCity({ kind: 'record', id: 'r3' }, records, data.bounds)).toBe(false);
    });
});
