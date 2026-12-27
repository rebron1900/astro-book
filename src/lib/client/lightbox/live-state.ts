/**
 * 沉浸灯箱 Live Photo / 视频播放的显式状态机（纯 reducer，不碰 DOM）。
 *
 * 播放相位：idle → loading → playing → ended / paused，加载或播放失败进入 error；
 * 所有异步完成事件（PLAY_OK / PLAY_ERROR / ENDED）都校验 token，
 * 切图、关闭或新一次播放使旧 token 失效后，迟到的回调不会改变状态。
 *
 * 长按交互单独用 HoldState 判别联合表达：
 * idle → pressing（按下计时中）→ holding（长按时播）→ 松手回 idle 并抑制随后的 click。
 */
export type LivePlaybackState =
    | { phase: 'idle' }
    | { phase: 'loading'; photoId: string; token: number }
    | { phase: 'playing'; photoId: string; token: number }
    | { phase: 'paused'; photoId: string; token: number }
    | { phase: 'ended'; photoId: string; token: number }
    | { phase: 'error'; photoId: string; token: number };

export type LivePlaybackEvent =
    | { type: 'LOAD_START'; photoId: string; token: number }
    | { type: 'PLAY_OK'; token: number }
    | { type: 'PLAY_ERROR'; token: number }
    | { type: 'STOP' }
    | { type: 'ENDED'; token?: number }
    | { type: 'RESET' };

export function transitionLivePlayback(state: LivePlaybackState, event: LivePlaybackEvent): LivePlaybackState {
    switch (event.type) {
        case 'LOAD_START':
            return { phase: 'loading', photoId: event.photoId, token: event.token };
        case 'PLAY_OK':
            if (state.phase !== 'loading' || state.token !== event.token) return state;
            return { phase: 'playing', photoId: state.photoId, token: event.token };
        case 'PLAY_ERROR':
            if ((state.phase !== 'loading' && state.phase !== 'playing') || state.token !== event.token) return state;
            return { phase: 'error', photoId: state.photoId, token: event.token };
        case 'STOP': {
            const photoId = 'photoId' in state ? state.photoId : '';
            const token = 'token' in state ? state.token : 0;
            return photoId ? { phase: 'paused', photoId, token } : { phase: 'idle' };
        }
        case 'ENDED':
            if (state.phase !== 'playing') return state;
            if (event.token !== undefined && event.token !== state.token) return state;
            return { phase: 'ended', photoId: state.photoId, token: state.token };
        case 'RESET':
            return { phase: 'idle' };
    }
}

export function isLivePlaying(state: LivePlaybackState): boolean {
    return state.phase === 'playing';
}

export function isLiveLoading(state: LivePlaybackState): boolean {
    return state.phase === 'loading';
}

export type LiveHoldState =
    | { mode: 'idle' }
    | { mode: 'pressing' }
    | { mode: 'holding' };

export type LiveHoldSignal = 'press' | 'hold-timeout' | 'release' | 'cancel';

export interface LiveHoldDecision {
    state: LiveHoldState;
    startTimer: boolean;
    clearTimer: boolean;
    /** 开始按住播放 */
    startPlay: boolean;
    /** 停止按住播放并抑制紧随其后的 click */
    stopPlayback: boolean;
    suppressClick: boolean;
}

/** 长按状态机单步转移：260ms 超时进入 holding，松手停播且吞掉本次合成 click。 */
export function decideLiveHold(current: LiveHoldState, signal: LiveHoldSignal, suppressClickBefore = false): LiveHoldDecision {
    const base = (state: LiveHoldState): LiveHoldDecision => ({
        state,
        startTimer: false,
        clearTimer: false,
        startPlay: false,
        stopPlayback: false,
        suppressClick: suppressClickBefore
    });

    if (signal === 'press') {
        return { ...base({ mode: 'pressing' }), startTimer: true, suppressClick: false };
    }
    if (signal === 'hold-timeout') {
        if (current.mode !== 'pressing') return base(current);
        return { ...base({ mode: 'holding' }), startPlay: true, suppressClick: true };
    }
    // release / cancel
    if (current.mode === 'holding') {
        return { ...base({ mode: 'idle' }), clearTimer: true, stopPlayback: true, suppressClick: true };
    }
    if (current.mode === 'pressing') {
        return { ...base({ mode: 'idle' }), clearTimer: true };
    }
    return base(current);
}

/** 处理一次 click：若刚结束长按则吞掉返回 false，否则返回 true 表示应执行点击切换播放。 */
export function consumeLiveClick(suppressClick: boolean): { runClick: boolean; nextSuppress: boolean } {
    if (suppressClick) return { runClick: false, nextSuppress: false };
    return { runClick: true, nextSuppress: false };
}
