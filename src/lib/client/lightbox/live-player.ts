/**
 * 沉浸灯箱 Live Photo / 视频播放器：绑定显式状态机（live-state.ts）与双层视频 DOM、
 * 右上角实况按钮（aria-pressed / is-loading / is-playing / hidden）及长按交互。
 *
 * 切图调用 clearLayers()、关闭调用 stop()、销毁调用 dispose()；所有异步回调以 token 防迟到。
 */
import type { PhotoItem } from '../../photos/types';
import { preparePhotoVideo } from './video-source';
import {
    consumeLiveClick,
    decideLiveHold,
    isLiveLoading,
    isLivePlaying,
    transitionLivePlayback,
    type LiveHoldState,
    type LivePlaybackState
} from './live-state';

export interface LivePlayerOptions {
    getVideos: () => HTMLVideoElement[];
    getCurrentVideo: () => HTMLVideoElement | null;
    getPhoto: () => PhotoItem | undefined;
    getBadge: () => HTMLButtonElement | null;
    getRoot: () => HTMLElement | null;
    setVideoProgress: (visible: boolean, percent?: number | null, loaded?: number, total?: number) => void;
    isReducedMotion: () => boolean;
    signal: AbortSignal;
}

export interface LivePlayerController {
    play: () => Promise<void>;
    stop: () => void;
    clearLayers: () => void;
    handleEnded: (video: HTMLVideoElement) => void;
    handleError: (video: HTMLVideoElement) => void;
    syncBadge: () => void;
    maybeAutoPlay: (photo: PhotoItem, changed: boolean) => void;
    isUnavailable: (photoId: string) => boolean;
    state: () => LivePlaybackState;
    dispose: () => void;
}

export function createLivePlayer(options: LivePlayerOptions): LivePlayerController {
    const unavailable = new Set<string>();
    let videoToken = 0;
    let state: LivePlaybackState = { phase: 'idle' };

    // 长按交互状态
    let holdState: LiveHoldState = { mode: 'idle' };
    let holdTimer = 0;
    let suppressLiveClick = false;

    function clearHoldTimer() {
        if (holdTimer) {
            window.clearTimeout(holdTimer);
            holdTimer = 0;
        }
    }

    function badgeResetVisual(badge: HTMLButtonElement | null) {
        badge?.classList.remove('is-loading', 'is-playing');
        badge?.setAttribute('aria-pressed', 'false');
    }

    function resetBadge() {
        badgeResetVisual(options.getBadge());
        options.getRoot()?.classList.remove('is-live-playing');
    }

    function applyVideoDomPlaying(video: HTMLVideoElement, playing: boolean) {
        video.classList.toggle('is-playing', playing);
        options.getRoot()?.classList.toggle('is-live-playing', playing);
        const badge = options.getBadge();
        badge?.classList.toggle('is-playing', playing);
        badge?.setAttribute('aria-pressed', playing ? 'true' : 'false');
    }

    function pauseAndRewind(video: HTMLVideoElement) {
        try {
            video.pause();
        } catch {
            // 合成环境或不支持媒体解码时忽略
        }
        try {
            video.currentTime = 0;
        } catch {
            // 同上
        }
    }

    function haltPlayback(nextState: LivePlaybackState) {
        state = nextState;
        for (const video of options.getVideos()) {
            pauseAndRewind(video);
            video.classList.remove('is-playing');
        }
        resetBadge();
        options.setVideoProgress(false);
    }

    function stop() {
        const next = transitionLivePlayback(state, { type: 'STOP' });
        videoToken += 1;
        haltPlayback(next);
    }

    function clearLayers() {
        videoToken += 1;
        state = { phase: 'idle' };
        for (const video of options.getVideos()) {
            pauseAndRewind(video);
            video.classList.remove('is-playing');
            video.hidden = true;
            video.removeAttribute('src');
            delete video.dataset.photoId;
        }
        resetBadge();
        const badge = options.getBadge();
        badge?.classList.remove('is-loading');
        options.setVideoProgress(false);
    }

    function syncBadge() {
        const badge = options.getBadge();
        if (!badge) return;
        const photo = options.getPhoto();
        const available = Boolean(photo?.video && !unavailable.has(photo.id));
        badge.hidden = !available;
        badge.classList.remove('is-loading', 'is-playing');
        badge.setAttribute('aria-pressed', 'false');
    }

    async function play(): Promise<void> {
        const photo = options.getPhoto();
        if (!photo?.video || unavailable.has(photo.id)) return;
        const video = options.getCurrentVideo();
        if (!video) return;
        if (state.phase === 'playing' && state.photoId === photo.id && isLivePlaying(state)) return;
        if (isLiveLoading(state)) return;

        const token = ++videoToken;
        state = transitionLivePlayback(state, { type: 'LOAD_START', photoId: photo.id, token });
        options.getBadge()?.classList.add('is-loading');
        options.setVideoProgress(true, null);
        try {
            const prepared = await preparePhotoVideo(photo, {
                onProgress: (loaded, total) => {
                    if (token !== videoToken || options.getPhoto()?.id !== photo.id) return;
                    const percent = total && total > 0 ? (loaded / total) * 100 : null;
                    options.setVideoProgress(true, percent, loaded, total ?? 0);
                }
            });
            if (token !== videoToken || options.getPhoto()?.id !== photo.id) return;
            // 字节就绪后进入 play() 等待缓冲期：保持不确定态直到出画或失败
            options.setVideoProgress(true, null);
            if (video.dataset.photoId !== photo.id || video.src !== prepared.url) {
                video.dataset.photoId = photo.id;
                video.hidden = false;
                video.src = prepared.url;
            }
            try {
                video.currentTime = 0;
            } catch {
                // 忽略合成环境 currentTime 设置异常
            }
            await video.play();
            if (token !== videoToken) {
                video.pause();
                return;
            }
            // 浏览器能读出时长但没有可解码的视频轨（如 Chrome 遇到 HEVC）时 videoWidth=0：按播不了降级
            if (!video.videoWidth || !video.videoHeight) {
                throw new Error('video_no_decodable_track');
            }
            state = transitionLivePlayback(state, { type: 'PLAY_OK', token });
            applyVideoDomPlaying(video, true);
        } catch {
            if (token === videoToken) {
                unavailable.add(photo.id);
                const errorState = transitionLivePlayback(state, { type: 'PLAY_ERROR', token });
                haltPlayback(errorState);
                syncBadge();
            }
        } finally {
            if (token === videoToken) {
                options.getBadge()?.classList.remove('is-loading');
                options.setVideoProgress(false);
            }
        }
    }

    function handleEnded(video: HTMLVideoElement) {
        if (video !== options.getCurrentVideo()) return;
        state = transitionLivePlayback(state, { type: 'ENDED' });
        video.classList.remove('is-playing');
        options.getBadge()?.classList.remove('is-playing');
        options.getRoot()?.classList.remove('is-live-playing');
        options.getBadge()?.setAttribute('aria-pressed', 'false');
        try {
            video.currentTime = 0;
        } catch {
            // 忽略
        }
    }

    function handleError(video: HTMLVideoElement) {
        const current = options.getPhoto();
        if (!current || video.dataset.photoId !== current.id) return;
        unavailable.add(current.id);
        videoToken += 1;
        haltPlayback({ phase: 'error', photoId: current.id, token: videoToken });
        const badge = options.getBadge();
        if (badge) badge.hidden = true;
        video.hidden = true;
    }

    function maybeAutoPlay(photo: PhotoItem, changed: boolean) {
        if (!changed) return;
        if (!photo.video || unavailable.has(photo.id)) return;
        if (options.isReducedMotion()) return;
        void play();
    }

    function applyHoldDecision(decision: ReturnType<typeof decideLiveHold>) {
        holdState = decision.state;
        suppressLiveClick = decision.suppressClick;
        if (decision.clearTimer) clearHoldTimer();
        if (decision.startPlay) void play();
        if (decision.stopPlayback) stop();
    }

    function endLiveHold() {
        applyHoldDecision(decideLiveHold(holdState, 'release', suppressLiveClick));
    }

    // 绑定长按与点击事件（统一走 signal，销毁时自动解绑）
    const badge = options.getBadge();
    if (badge) {
        badge.addEventListener(
            'pointerdown',
            (event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                applyHoldDecision(decideLiveHold(holdState, 'press'));
                clearHoldTimer();
                try {
                    badge.setPointerCapture(event.pointerId);
                } catch {
                    // 合成事件或不支持指针捕获的环境忽略
                }
                holdTimer = window.setTimeout(() => {
                    holdTimer = 0;
                    applyHoldDecision(decideLiveHold(holdState, 'hold-timeout', true));
                }, 260);
            },
            { signal: options.signal }
        );
        badge.addEventListener('pointerup', endLiveHold, { signal: options.signal });
        badge.addEventListener('pointercancel', endLiveHold, { signal: options.signal });
        badge.addEventListener('pointerleave', endLiveHold, { signal: options.signal });
        badge.addEventListener('contextmenu', (event) => event.preventDefault(), { signal: options.signal });
        badge.addEventListener(
            'click',
            (event) => {
                event.stopPropagation();
                const consumed = consumeLiveClick(suppressLiveClick);
                suppressLiveClick = consumed.nextSuppress;
                if (!consumed.runClick) return;
                if (state.phase === 'playing' && state.photoId === options.getPhoto()?.id) {
                    stop();
                    syncBadge();
                } else {
                    void play();
                }
            },
            { signal: options.signal }
        );
    }

    return {
        play,
        stop,
        clearLayers,
        handleEnded,
        handleError,
        syncBadge,
        maybeAutoPlay,
        isUnavailable: (photoId) => unavailable.has(photoId),
        state: () => state,
        dispose: () => {
            clearHoldTimer();
            stop();
            unavailable.clear();
        }
    };
}
