import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preparePhotoVideoMock = vi.hoisted(() => vi.fn());
const tippyInstances = vi.hoisted(() => [] as Array<{ target: Element; destroy: ReturnType<typeof vi.fn> }>);

vi.mock('../../src/lib/client/tippy', () => ({
    createTippy: vi.fn((target: Element) => {
        const tip = { target, destroy: vi.fn() };
        tippyInstances.push(tip);
        return [tip];
    })
}));

vi.mock('../../src/lib/client/photo-ratings', () => ({
    loadAllRatings: async () => ({}),
    getCachedRating: () => null,
    getCachedMyScore: () => null,
    submitPhotoRating: async () => ({}),
    RATING_CHANGE_EVENT: 'photo-rating-change'
}));

vi.mock('../../src/lib/client/lightbox/image-loader', () => ({
    createImageLoader: () => ({
        load: () => {},
        kick: () => {},
        cancel: () => {},
        state: () => ({ phase: 'idle' })
    })
}));

vi.mock('../../src/lib/client/lightbox/video-source', () => ({
    preparePhotoVideo: preparePhotoVideoMock,
    clearVideoCache: vi.fn()
}));

import { closePhotoLightbox, openPhotoLightbox, resetPhotoLightbox } from '../../src/lib/client/photo-lightbox';
import {
    consumeLiveClick,
    decideLiveHold,
    transitionLivePlayback,
    type LiveHoldState,
    type LivePlaybackState
} from '../../src/lib/client/lightbox/live-state';
import { computePanBounds, computeZoomAtPoint } from '../../src/lib/client/lightbox/stage-transform';
import { formatProgressBytes, formatProgressPercent } from '../../src/lib/client/lightbox/progress-card';
import { resolveLightboxKeyAction } from '../../src/lib/client/lightbox/keyboard';
import type { PhotoItem } from '../../src/lib/photos/types';

type Dom = ReturnType<typeof parseHTML>;
let dom: Dom;
let playMock: ReturnType<typeof vi.fn>;
let pauseMock: ReturnType<typeof vi.fn>;

const photo = (id: string, withVideo = true): PhotoItem =>
    ({
        id,
        albumIds: [],
        albumSlugs: [],
        width: 1200,
        height: 1600,
        title: id,
        originalUrl: `https://cdn.test/${id}/orig.jpg`,
        thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
        ...(withVideo ? { video: { type: 'live-photo', videoUrl: `https://cdn.test/${id}/v.mp4` } } : {})
    }) as PhotoItem;

const flushMicro = async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

function makeEvent(type: string, props: Record<string, unknown> = {}): Event {
    const ev = new (dom.window as unknown as { Event: typeof Event }).Event(type, { bubbles: true, cancelable: true });
    for (const [k, v] of Object.entries(props)) {
        Object.defineProperty(ev, k, { value: v, configurable: true, enumerable: true });
    }
    return ev;
}

const badge = () => document.querySelector('.plb-live-btn') as HTMLButtonElement;
const currentVideo = () => document.querySelector('.plb-slide.is-current video') as HTMLVideoElement;

describe('Live Photo / 视频显式播放状态机（纯 reducer）', () => {
    it('idle → loading → playing → ended / paused 全链路流转', () => {
        let s: LivePlaybackState = { phase: 'idle' };
        s = transitionLivePlayback(s, { type: 'LOAD_START', photoId: 'a', token: 1 });
        expect(s).toEqual({ phase: 'loading', photoId: 'a', token: 1 });
        s = transitionLivePlayback(s, { type: 'PLAY_OK', token: 1 });
        expect(s.phase).toBe('playing');
        s = transitionLivePlayback(s, { type: 'ENDED' });
        expect(s.phase).toBe('ended');

        s = transitionLivePlayback(s, { type: 'LOAD_START', photoId: 'a', token: 2 });
        s = transitionLivePlayback(s, { type: 'PLAY_OK', token: 2 });
        s = transitionLivePlayback(s, { type: 'STOP' });
        expect(s.phase).toBe('paused');
        s = transitionLivePlayback(s, { type: 'RESET' });
        expect(s).toEqual({ phase: 'idle' });
    });

    it('token 不匹配与已复位状态下的事件一律忽略（防迟到回调污染）', () => {
        let s: LivePlaybackState = transitionLivePlayback({ phase: 'idle' }, { type: 'LOAD_START', photoId: 'a', token: 5 });
        s = transitionLivePlayback(s, { type: 'PLAY_OK', token: 4 });
        expect(s.phase).toBe('loading');
        s = transitionLivePlayback(s, { type: 'PLAY_ERROR', token: 4 });
        expect(s.phase).toBe('loading');

        s = transitionLivePlayback({ phase: 'idle' }, { type: 'RESET' });
        expect(transitionLivePlayback(s, { type: 'PLAY_OK', token: 5 })).toEqual({ phase: 'idle' });

        const loadingErr = transitionLivePlayback({ phase: 'loading', photoId: 'b', token: 9 }, { type: 'PLAY_ERROR', token: 9 });
        expect(loadingErr).toEqual({ phase: 'error', photoId: 'b', token: 9 });
    });

    it('长按状态机：短按不播，长按 260ms 播、松手停且吞掉一次 click，下一次 click 恢复正常', () => {
        let hold: LiveHoldState = { mode: 'idle' };
        let decision = decideLiveHold(hold, 'press');
        hold = decision.state;
        expect(decision.startTimer).toBe(true);
        expect(decision.startPlay).toBe(false);

        // 短按松手：不触发播放也不抑制 click
        const shortRelease = decideLiveHold(hold, 'release');
        expect(shortRelease.stopPlayback).toBe(false);
        expect(shortRelease.suppressClick).toBe(false);
        expect(consumeLiveClick(shortRelease.suppressClick).runClick).toBe(true);

        // 长按超时 → 播放；松手 → 停播并吞掉合成 click
        decision = decideLiveHold({ mode: 'pressing' }, 'hold-timeout');
        hold = decision.state;
        expect(decision.startPlay).toBe(true);
        const longRelease = decideLiveHold(hold, 'release', true);
        expect(longRelease.stopPlayback).toBe(true);
        expect(longRelease.state.mode).toBe('idle');

        const c1 = consumeLiveClick(longRelease.suppressClick);
        expect(c1.runClick).toBe(false);
        const c2 = consumeLiveClick(c1.nextSuppress);
        expect(c2.runClick).toBe(true);
    });
});

describe('舞台缩放、进度格式化与键盘映射纯函数', () => {
    it('computeZoomAtPoint 锚点不动且倍率夹在 1–5', () => {
        const next = computeZoomAtPoint({
            scale: 1,
            tx: 0,
            ty: 0,
            value: 2,
            anchorX: 400,
            anchorY: 300,
            rect: { left: 0, top: 0, width: 1000, height: 800 }
        });
        // 中心 (500,400)，锚点 cx=-100；世界偏移 worldX=(-100-0)/1=-100，新 tx = cx - worldX*2 = +100
        expect(next).toEqual({ scale: 2, tx: 100, ty: 100 });
        expect(computeZoomAtPoint({ ...next, scale: 2, value: 99, anchorX: 0, anchorY: 0, rect: { left: 0, top: 0, width: 1000, height: 800 } }).scale).toBe(5);
    });

    it('computePanBounds 与进度/键盘纯函数', () => {
        expect(computePanBounds({ scale: 2, boxW: 800, boxH: 600, stageW: 800, stageH: 600, naturalW: 1600, naturalH: 1200 }))
            .toEqual({ limitX: 400, limitY: 300 });
        expect(formatProgressPercent(123.6)).toBe('100%');
        expect(formatProgressBytes(512 * 1024, 1024 * 1024)).toBe('0.5MB / 1.0MB');
        expect(resolveLightboxKeyAction('Escape', 'BODY', false, false)).toBe('close');
        expect(resolveLightboxKeyAction('Escape', 'BODY', false, true)).toBe('close-share');
        expect(resolveLightboxKeyAction('ArrowRight', 'INPUT', false, false)).toBe(null);
        expect(resolveLightboxKeyAction('Tab', 'BODY', false, false)).toBe('focus-cycle');
    });
});

describe('灯箱内 Live Photo 长按与销毁集成（live-player.ts）', () => {
    beforeEach(() => {
        dom = parseHTML('<!doctype html><html><body></body></html>');
        const { document, window } = dom;
        vi.stubGlobal('document', document);
        vi.stubGlobal('window', window);
        vi.stubGlobal('HTMLElement', window.HTMLElement);
        vi.stubGlobal('Image', (window as unknown as Record<string, unknown>).Image);
        vi.stubGlobal('CustomEvent', window.CustomEvent);
        vi.stubGlobal('Event', window.Event);
        (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => {};
        (window as unknown as Record<string, unknown>).matchMedia = (query: string) => ({
            matches: query.includes('prefers-reduced-motion') ? false : query.includes('58.0625'),
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {}
        });
        const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
        playMock = vi.fn(() => Promise.resolve());
        pauseMock = vi.fn();
        proto.play = playMock;
        proto.pause = pauseMock;
        Object.defineProperty(proto, 'videoWidth', { configurable: true, get: () => 1200 });
        Object.defineProperty(proto, 'videoHeight', { configurable: true, get: () => 1600 });

        vi.useFakeTimers();
        const w = window as unknown as Record<string, unknown>;
        w.setTimeout = setTimeout;
        w.clearTimeout = clearTimeout;

        preparePhotoVideoMock.mockReset().mockImplementation(async (item: PhotoItem) => ({ url: `blob:${item.id}`, direct: false }));
        tippyInstances.length = 0;
    });

    afterEach(() => {
        resetPhotoLightbox();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('长按 260ms 播放、松手停播并抑制紧随 click；普通点击切换播放/停止并维护 aria-pressed', async () => {
        openPhotoLightbox([photo('hold-a', true)], 0);
        // 进入自动播放先等其完成，再 stop 回基线测试长按
        await vi.advanceTimersByTimeAsync(10);
        await flushMicro();
        closePhotoLightbox();
        await vi.advanceTimersByTimeAsync(250);

        openPhotoLightbox([photo('plain', false), photo('hold-b', true)], 0);
        await vi.advanceTimersByTimeAsync(10);
        expect(badge().hidden).toBe(true);

        // 切到第 2 张带视频照片（开 startIndex 0 切过去 → 会自动播放一次）
        openPhotoLightbox([photo('hold-b', true)], 0);
        await vi.advanceTimersByTimeAsync(10);
        await flushMicro();
        expect(badge().getAttribute('aria-pressed')).toBe('true');
        badge().dispatchEvent(makeEvent('click'));
        expect(badge().getAttribute('aria-pressed')).toBe('false');

        // 长按
        badge().dispatchEvent(makeEvent('pointerdown', { button: 0, pointerId: 1 }));
        expect(preparePhotoVideoMock.mock.calls.length).toBeGreaterThan(0);
        const callsBeforeHold = preparePhotoVideoMock.mock.calls.length;
        await vi.advanceTimersByTimeAsync(300);
        await flushMicro();
        expect(preparePhotoVideoMock.mock.calls.length).toBe(callsBeforeHold + 1);
        expect(badge().getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelector('.plb')?.classList.contains('is-live-playing')).toBe(true);

        badge().dispatchEvent(makeEvent('pointerup', { pointerId: 1 }));
        expect(badge().getAttribute('aria-pressed')).toBe('false');
        expect(document.querySelector('.plb')?.classList.contains('is-live-playing')).toBe(false);
        expect(pauseMock).toHaveBeenCalled();

        // 长按后的合成 click 被吞掉：不重新播放
        badge().dispatchEvent(makeEvent('click'));
        await flushMicro();
        expect(badge().getAttribute('aria-pressed')).toBe('false');
        expect(preparePhotoVideoMock.mock.calls.length).toBe(callsBeforeHold + 1);

        // 再点一次正常播放
        badge().dispatchEvent(makeEvent('click'));
        await flushMicro();
        expect(badge().getAttribute('aria-pressed')).toBe('true');
    });

    it('关闭/切页 resetPhotoLightbox 暂停视频、清理 root 锁滚动、销毁 tippy 且无残留 DOM', async () => {
        const a = photo('clean-a', true);
        const b = photo('clean-b', true);
        openPhotoLightbox([a, b], 0);
        await vi.advanceTimersByTimeAsync(10);
        await flushMicro();
        expect(badge().getAttribute('aria-pressed')).toBe('true');
        expect(tippyInstances.length).toBeGreaterThan(0);

        // 切图立即停旧视频、重置 aria-pressed
        (document.querySelector('.plb-nav.is-next') as HTMLButtonElement).click();
        await flushMicro();
        expect(currentVideo()).toBeTruthy();

        // 事件契约：closePhotoLightbox 派发一次 photo-lightbox:close
        let closeEvents = 0;
        document.addEventListener('photo-lightbox:close', () => {
            closeEvents += 1;
        });
        closePhotoLightbox();
        expect(closeEvents).toBe(1);
        expect(badge().getAttribute('aria-pressed')).toBe('false');
        expect(document.documentElement.classList.contains('plb-open')).toBe(false);

        document.dispatchEvent(new (window as unknown as { Event: typeof Event }).Event('astro:before-swap'));
        expect(document.querySelector('.plb')).toBeNull();
        expect(tippyInstances.every((tip) => tip.destroy.mock.calls.length >= 1)).toBe(true);

        // 再开再 reset 不残留重复 DOM 或监听
        openPhotoLightbox([a], 0);
        expect(document.querySelectorAll('.plb')).toHaveLength(1);
        resetPhotoLightbox();
        expect(document.querySelectorAll('.plb')).toHaveLength(0);
        expect(document.documentElement.classList.contains('plb-open')).toBe(false);
    });
});
