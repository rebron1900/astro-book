/**
 * 运动轨迹第一视角重播状态机与纯轨迹数学。
 *
 * 状态：idle（未重播）→ playing（自动播放）⇄ paused（暂停/拖动进度）→ finished（播完停留）
 * finished 停留窗口内可 resume 从头重播，或由计时器自动回到 idle。
 * 所有 RAF / 计时器只由本模块创建与销毁，dispose() 后不再触发任何回调。
 */
import {
    REPLAY_BEARING_TAU_MS,
    REPLAY_CENTER_AHEAD_METERS,
    REPLAY_HEADING_AHEAD_METERS,
    REPLAY_HEADING_BEHIND_METERS,
    REPLAY_INTRO_MS,
    REPLAY_MAX_TURN_PER_FRAME,
    REPLAY_PITCH,
    REPLAY_ZOOM
} from './constants';
import { bearingBetween, distanceMeters, smoothCoordinates } from './geometry';

export type ReplayMachineState = 'idle' | 'playing' | 'paused' | 'finished';

export interface ReplayRouteData {
    coordinates: Array<[number, number]>;
    cumulative: number[];
    total: number;
    color: string;
    /** 只给镜头用的平滑轨迹，避免高差大 / GPS 抖动时镜头左右摆 */
    cameraCoordinates: Array<[number, number]>;
    cameraCumulative: number[];
    cameraTotal: number;
}

export interface ReplayRenderFrame {
    /** 绘制渐变进度（0~1，绘制最小 0.0004） */
    progress: number;
    /** 镜头由全局过渡到第一视角的比例（0~1） */
    intro: number;
    now: number;
    /** 是否重置镜头朝向低通缓存（开始 / 重新从头 / 拖动进度时为 true） */
    resetBearing: boolean;
}

export interface ReplayMachineEvents {
    /** 挂载重播 source/layer；返回 false 表示准备失败，状态机保持 idle */
    onPrepare: () => boolean;
    onRender: (frame: ReplayRenderFrame) => void;
    /** 重播激活/退出（驱动 UI 重播控制条显隐，对应原 onReplayChange） */
    onActiveChange: (active: boolean) => void;
    onPlaybackChange: (playing: boolean) => void;
    onProgress: (progress: number) => void;
    /** 回到 idle 时清理图层并决定是否恢复镜头（切范围时 false，手动结束/自然播完 true） */
    onSettled: (restoreCamera: boolean) => void;
}

export interface ReplayScheduler {
    now(): number;
    requestFrame(callback: (now: number) => void): number;
    cancelFrame(id: number): void;
    setTimer(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
    clearTimer(timer: ReturnType<typeof setTimeout>): void;
}

/** 默认浏览器调度器：只在被调用时读全局 API，模块顶层不碰 window */
export const defaultReplayScheduler: ReplayScheduler = {
    now: () => performance.now(),
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (id) => cancelAnimationFrame(id),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (timer) => clearTimeout(timer)
};

const PROGRESS_EMIT_INTERVAL_MS = 70;
const REPLAY_FINISH_HOLD_MS = 560;
const REDUCED_MOTION_HOLD_MS = 950;
const MIN_DRAW_PROGRESS = 0.0004;

export function clampProgress(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(1, Math.max(0, value));
}

export function cumulativeDistances(coordinates: Array<[number, number]>): number[] {
    const cumulative = [0];
    for (let index = 1; index < coordinates.length; index += 1) {
        cumulative.push(cumulative[index - 1] + distanceMeters(coordinates[index - 1], coordinates[index]));
    }
    return cumulative;
}

/** 按累计距离在轨迹上插值坐标（二分查找所在线段） */
export function pointAtDistance(coordinates: Array<[number, number]>, cumulative: number[], total: number, distance: number): [number, number] | null {
    if (!coordinates.length) return null;
    const target = Math.min(total, Math.max(0, distance));
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (cumulative[mid] < target) low = mid + 1;
        else high = mid;
    }
    const index = Math.max(1, low);
    const from = cumulative[index - 1] ?? 0;
    const to = cumulative[index] ?? total;
    const ratio = to > from ? (target - from) / (to - from) : 0;
    const start = coordinates[index - 1] ?? coordinates[0];
    const end = coordinates[index] ?? start;
    return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio];
}

export function buildReplayRouteData(source: Array<[number, number]>, color: string): ReplayRouteData | null {
    if (!source || source.length < 2) return null;
    const coordinates = source.map(([lng, lat]) => [lng, lat] as [number, number]);
    const cumulative = cumulativeDistances(coordinates);
    const total = cumulative[cumulative.length - 1];
    if (!(total > 0)) return null;

    const cameraCoordinates = smoothCoordinates(coordinates, 3);
    const cameraCumulative = cumulativeDistances(cameraCoordinates);
    const cameraTotal = cameraCumulative[cameraCumulative.length - 1];

    return {
        coordinates,
        cumulative,
        total,
        color,
        cameraCoordinates,
        cameraCumulative,
        cameraTotal: cameraTotal > 0 ? cameraTotal : total
    };
}

/** 第一视角速度按轨迹长度调整（4s ~ 14s）；减少动态效果时 duration 为 0 */
export function replayDurationMs(totalMeters: number, animateCamera: boolean): number {
    if (!animateCamera) return 0;
    return Math.round(Math.min(14000, Math.max(4000, 2600 + (totalMeters / 1000) * 620)));
}

/** 镜头朝向单步低通：小抖动不转、大步长按时间常数收敛且限制单帧最大转角 */
export function stepBearing(current: number | null, target: number, dtMs: number): number {
    if (current === null) return ((target % 360) + 360) % 360;
    const delta = ((target - current + 540) % 360) - 180;
    if (Math.abs(delta) <= 0.3) return current;
    const dt = Math.min(120, Math.max(0, dtMs));
    const alpha = 1 - Math.exp(-dt / REPLAY_BEARING_TAU_MS);
    const maxStep = Math.min(REPLAY_MAX_TURN_PER_FRAME, (dt / 16.67) * REPLAY_MAX_TURN_PER_FRAME);
    const step = Math.max(-maxStep, Math.min(maxStep, delta * alpha));
    return (current + step + 360) % 360;
}

/** 计算某绘制进度对应的第一视角目标镜头（中心前移、行进方向、固定俯仰/缩放） */
export function replayCameraTarget(
    route: ReplayRouteData,
    progress: number,
    currentBearing: number | null,
    dtMs: number
): { center: [number, number]; bearing: number; zoom: number; pitch: number } | null {
    const headDistance = Math.min(route.cameraTotal, Math.max(0, progress * route.cameraTotal));
    const pointAtCamera = (distance: number) => pointAtDistance(route.cameraCoordinates, route.cameraCumulative, route.cameraTotal, distance);
    const center = pointAtCamera(headDistance + REPLAY_CENTER_AHEAD_METERS) ?? pointAtCamera(headDistance);
    if (!center) return null;

    const from = pointAtCamera(Math.max(0, headDistance - REPLAY_HEADING_BEHIND_METERS));
    const to = pointAtCamera(Math.min(route.cameraTotal, headDistance + REPLAY_HEADING_AHEAD_METERS));
    let bearing = currentBearing;
    if (from && to && distanceMeters(from, to) > 1) {
        bearing = stepBearing(bearing, bearingBetween(from, to), dtMs);
    }
    return { center, bearing: bearing ?? 0, zoom: REPLAY_ZOOM, pitch: REPLAY_PITCH };
}

/** 显式重播状态机（与 Mapbox 解耦，渲染/图层副作用由 events 回调交给宿主） */
export class ReplayMachine {
    private stateValue: ReplayMachineState = 'idle';
    private frameId: number | null = null;
    private finishTimer: ReturnType<typeof setTimeout> | null = null;
    private progressValue = 0;
    private durationMs = 0;
    private startedAt = 0;
    private resumedAt = 0;
    private introElapsed = 0;
    private lastProgressEmitAt = Number.NEGATIVE_INFINITY;
    private disposed = false;

    constructor(
        private readonly events: ReplayMachineEvents,
        private readonly scheduler: ReplayScheduler = defaultReplayScheduler
    ) {}

    get state(): ReplayMachineState {
        return this.stateValue;
    }

    get isActive(): boolean {
        return this.stateValue !== 'idle';
    }

    get isPlaying(): boolean {
        return this.stateValue === 'playing';
    }

    get progress(): number {
        return this.progressValue;
    }

    start(durationMs: number): boolean {
        if (this.disposed || this.stateValue !== 'idle') return false;
        this.durationMs = Math.max(0, durationMs);
        this.clearScheduled();
        if (!this.events.onPrepare()) {
            this.stateValue = 'idle';
            return false;
        }

        this.progressValue = 0;
        this.introElapsed = 0;
        this.lastProgressEmitAt = Number.NEGATIVE_INFINITY;
        const now = this.scheduler.now();

        if (this.durationMs === 0) {
            // 减少动态效果：直接画完整条线，短暂停留后恢复
            this.stateValue = 'finished';
            this.progressValue = 1;
            this.introElapsed = 1;
            this.events.onActiveChange(true);
            this.events.onRender({ progress: 1, intro: 1, now, resetBearing: true });
            this.emitProgress(1, true);
            this.events.onPlaybackChange(false);
            this.finishTimer = this.scheduler.setTimer(() => {
                this.finishTimer = null;
                this.settle(false);
            }, REDUCED_MOTION_HOLD_MS);
            return true;
        }

        this.stateValue = 'playing';
        this.startedAt = now;
        this.resumedAt = now;
        this.events.onActiveChange(true);
        this.events.onPlaybackChange(true);
        this.events.onRender({ progress: MIN_DRAW_PROGRESS, intro: 0, now, resetBearing: true });
        this.emitProgress(0, true);
        this.scheduleFrame();
        return true;
    }

    pause(): void {
        if (this.stateValue !== 'playing') return;
        const now = this.scheduler.now();
        this.introElapsed = Math.min(1, this.introElapsed + (now - this.resumedAt) / REPLAY_INTRO_MS);
        this.clearScheduled();
        this.stateValue = 'paused';
        this.events.onPlaybackChange(false);
    }

    resume(): void {
        if (this.disposed || (this.stateValue !== 'paused' && this.stateValue !== 'finished') || this.durationMs <= 0) return;
        if (this.finishTimer !== null) {
            this.scheduler.clearTimer(this.finishTimer);
            this.finishTimer = null;
        }
        const now = this.scheduler.now();
        // 播到 100% 后再次点播放：从头再画一遍
        if (this.progressValue >= 0.999) {
            this.progressValue = 0;
            this.introElapsed = 1;
            this.events.onRender({ progress: MIN_DRAW_PROGRESS, intro: 1, now, resetBearing: true });
            this.emitProgress(0, true);
        }
        this.stateValue = 'playing';
        this.startedAt = now - this.progressValue * this.durationMs;
        this.resumedAt = now;
        this.events.onPlaybackChange(true);
        this.scheduleFrame();
    }

    seek(progress: number): void {
        if (this.stateValue === 'idle') return;
        const wasPlaying = this.stateValue === 'playing';
        this.clearScheduled();
        this.stateValue = 'paused';
        const value = clampProgress(progress);
        this.progressValue = value;
        this.introElapsed = 1;
        const now = this.scheduler.now();
        this.startedAt = now - value * this.durationMs;
        this.resumedAt = now;
        this.events.onRender({ progress: value, intro: 1, now, resetBearing: true });
        this.emitProgress(value, true);
        if (wasPlaying) this.events.onPlaybackChange(false);
    }

    stop(restoreCamera = false): void {
        if (this.stateValue === 'idle') return;
        this.settle(restoreCamera);
    }

    /** 彻底释放：取消全部 RAF/计时器并进入 idle，不再触发宿主回调 */
    dispose(): void {
        this.disposed = true;
        this.clearScheduled();
        this.stateValue = 'idle';
    }

    private settle(restoreCamera: boolean): void {
        this.clearScheduled();
        this.stateValue = 'idle';
        this.progressValue = 0;
        this.introElapsed = 0;
        this.events.onPlaybackChange(false);
        this.events.onActiveChange(false);
        this.events.onSettled(restoreCamera);
    }

    private scheduleFrame(): void {
        if (this.frameId !== null || this.stateValue !== 'playing') return;
        this.frameId = this.scheduler.requestFrame(this.tick);
    }

    private tick = (now: number): void => {
        this.frameId = null;
        if (this.stateValue !== 'playing') return;
        const elapsed = this.durationMs > 0 ? (now - this.startedAt) / this.durationMs : 1;
        const progress = Math.min(1, Math.max(MIN_DRAW_PROGRESS, elapsed));
        this.progressValue = progress;
        const intro = Math.min(1, this.introElapsed + (now - this.resumedAt) / REPLAY_INTRO_MS);
        this.events.onRender({ progress, intro, now, resetBearing: false });
        this.emitProgress(progress);
        if (elapsed < 1) {
            this.scheduleFrame();
            return;
        }
        this.stateValue = 'finished';
        this.events.onPlaybackChange(false);
        this.emitProgress(1, true);
        this.finishTimer = this.scheduler.setTimer(() => {
            this.finishTimer = null;
            this.settle(true);
        }, REPLAY_FINISH_HOLD_MS);
    };

    private emitProgress(progress: number, force = false): void {
        const now = this.scheduler.now();
        if (!force && now - this.lastProgressEmitAt < PROGRESS_EMIT_INTERVAL_MS) return;
        this.lastProgressEmitAt = now;
        this.events.onProgress(clampProgress(progress));
    }

    private clearScheduled(): void {
        if (this.frameId !== null) {
            this.scheduler.cancelFrame(this.frameId);
            this.frameId = null;
        }
        if (this.finishTimer !== null) {
            this.scheduler.clearTimer(this.finishTimer);
            this.finishTimer = null;
        }
    }
}
