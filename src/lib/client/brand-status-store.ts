/**
 * 左上角 brand 徽标与单气泡浮卡的共享内存状态：
 * brand-listen / brand-watch 两个轮询模块各自写入最新快照，浮卡控制器统一订阅并原地更新，
 * 避免两个 tippy 实例在双播翻面时互相抢占或残留单边旧内容。
 */
import type { NowWatchingData } from '../brand-now-watching';
import type { MusicTipData } from './music-player';

export interface BrandListenState {
    track: MusicTipData;
    startedAt: number;
}

export interface BrandStatusSnapshot {
    listen: BrandListenState | null;
    watch: NowWatchingData | null;
}

let listenState: BrandListenState | null = null;
let watchState: NowWatchingData | null = null;
const listeners = new Set<() => void>();

function notify(): void {
    listeners.forEach((listener) => listener());
}

export function setBrandListenState(track: MusicTipData | null, startedAt: number): void {
    listenState = track ? { track, startedAt } : null;
    notify();
}

export function setBrandWatchState(data: NowWatchingData | null): void {
    watchState = data;
    notify();
}

export function getBrandListenState(): BrandListenState | null {
    return listenState;
}

export function getBrandWatchState(): NowWatchingData | null {
    return watchState;
}

export function getBrandStatusSnapshot(): BrandStatusSnapshot {
    return { listen: listenState, watch: watchState };
}

export function subscribeBrandStatus(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
