import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as barrel from '../../src/lib/client/lightbox';
import * as geometry from '../../src/lib/client/lightbox/geometry';
import {
    computeHorizontalDragTransform,
    computeVerticalDragVisual,
    decideDragAxis,
    isDoubleTap,
    shouldTriggerHorizontalSwipe,
    shouldTriggerVerticalClose
} from '../../src/lib/client/lightbox/geometry';

type Dom = ReturnType<typeof parseHTML>;

let dom: Dom;

function makeEvent(type: string, props: Record<string, unknown> = {}): Event {
    const ev = new (dom.window as unknown as { Event: typeof Event }).Event(type, { bubbles: true, cancelable: true });
    for (const [k, v] of Object.entries(props)) {
        Object.defineProperty(ev, k, { value: v, configurable: true, enumerable: true });
    }
    return ev;
}

function stubRafAndTimers() {
    vi.useFakeTimers();
    const w = dom.window as unknown as Record<string, unknown>;
    w.setTimeout = setTimeout;
    w.clearTimeout = clearTimeout;
    w.setInterval = setInterval;
    w.clearInterval = clearInterval;
    const raf = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0) as unknown as number;
    const caf = (id: number) => clearTimeout(id);
    vi.stubGlobal('requestAnimationFrame', raf);
    vi.stubGlobal('cancelAnimationFrame', caf);
    w.requestAnimationFrame = raf;
    w.cancelAnimationFrame = caf;
}

class FakeImage {
    static autoLoad = true;
    static instances: FakeImage[] = [];
    decoding = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
    private _src = '';

    constructor() {
        FakeImage.instances.push(this);
    }
    get src() {
        return this._src;
    }
    set src(value: string) {
        this._src = value;
        if (FakeImage.autoLoad && value) {
            this.complete = true;
            this.naturalWidth = 1600;
            this.naturalHeight = 1200;
        }
    }
    decode() {
        return Promise.resolve();
    }
    triggerError() {
        this.complete = false;
        this.naturalWidth = 0;
        this.onerror?.();
    }
}

function setupDom() {
    dom = parseHTML('<!doctype html><html><body><div class="markdown"></div></body></html>');
    const { window, document } = dom;
    const container = document.querySelector('.markdown')!;
    const imgs: HTMLImageElement[] = [];
    for (let i = 0; i < 3; i += 1) {
        const img = document.createElement('img');
        img.setAttribute('src', `https://cdn.test/thumb-${i}.jpg`);
        img.setAttribute('data-photo-hd', `https://cdn.test/hd-${i}.jpg`);
        img.setAttribute('alt', `图 ${i + 1}`);
        Object.defineProperty(img, 'naturalWidth', { value: 1200, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: 900, configurable: true });
        img.getBoundingClientRect = () => ({
            width: 120,
            height: 90,
            left: 40 + i * 130,
            top: 80,
            right: 160 + i * 130,
            bottom: 170
        }) as DOMRect;
        container.appendChild(img);
        imgs.push(img);
    }

    const w = window as unknown as Record<string, unknown>;
    w.innerWidth = 1280;
    w.innerHeight = 800;
    w.devicePixelRatio = 2;
    w.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
    w.getComputedStyle = () => ({ borderRadius: '8px' });
    w.focus = () => {};

    vi.stubGlobal('window', window);
    vi.stubGlobal('document', document);
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    vi.stubGlobal('HTMLImageElement', window.HTMLImageElement);
    vi.stubGlobal('Image', FakeImage);
    return { imgs, container };
}

describe('正文灯箱纯手势与几何判定（geometry.ts）', () => {
    it('barrel 完整转发原几何与生命周期导出', () => {
        expect(barrel.clampPanOffset).toBe(geometry.clampPanOffset);
        expect(barrel.computeZoomAnchorOffset).toBe(geometry.computeZoomAnchorOffset);
        expect(barrel.fitBox).toBe(geometry.fitBox);
        expect(barrel.extractWidthHint).toBe(geometry.extractWidthHint);
        expect(barrel.selectBestCandidate).toBe(geometry.selectBestCandidate);
        expect(barrel.computeFlipTransform).toBe(geometry.computeFlipTransform);
        expect(barrel.isRectVisibleInViewport).toBe(geometry.isRectVisibleInViewport);
        expect(typeof barrel.openLightbox).toBe('function');
        expect(typeof barrel.close).toBe('function');
        expect(typeof barrel.resetLightbox).toBe('function');
        expect(typeof barrel.cleanupDetachedLightbox).toBe('function');
        expect(typeof barrel.isLightboxOpen).toBe('function');
    });

    it('双轴锁定 decideDragAxis：8px 死区与 1.15 横向优势比', () => {
        expect(decideDragAxis(5, 3, 'none')).toBe('none');
        expect(decideDragAxis(20, 17, 'none')).toBe('x'); // 20 > 17*1.15=19.55
        expect(decideDragAxis(19, 17, 'none')).toBe('y');
        expect(decideDragAxis(40, 40, 'none')).toBe('y');
        // 已锁定轴不被后续反向位移改变
        expect(decideDragAxis(50, 2, 'y')).toBe('y');
    });

    it('横滑阻尼、纵滑缩放与遮罩透明度计算保持原公式', () => {
        expect(computeHorizontalDragTransform(50, 3)).toBe('translate3d(50.0px, 0, 0) scale(1)');
        expect(computeHorizontalDragTransform(50, 1)).toBe('translate3d(11.0px, 0, 0) scale(1)');
        expect(computeVerticalDragVisual(360)).toEqual({
            transform: 'translate3d(0, 360.0px, 0) scale(0.8400)',
            overlayOpacity: '0.180'
        });
    });

    it('松手阈值：横滑/纵滑速度与距离判定、双触窗口判定', () => {
        expect(shouldTriggerHorizontalSwipe(-80, 300, 375)).toBe(true);
        expect(shouldTriggerHorizontalSwipe(-30, 60, 375)).toBe(true); // 速度 0.5 > 0.35 且 >24
        expect(shouldTriggerHorizontalSwipe(-20, 300, 375)).toBe(false);
        expect(shouldTriggerVerticalClose(80, 400)).toBe(true);
        expect(shouldTriggerVerticalClose(35, 50)).toBe(true); // 速度 0.7 > 0.45 且 >28
        expect(shouldTriggerVerticalClose(20, 400)).toBe(false);
        expect(isDoubleTap(1000, 1250, 10, 10, 25, 20)).toBe(true);
        expect(isDoubleTap(1000, 1350, 10, 10, 12, 12)).toBe(false);
        expect(isDoubleTap(1000, 1100, 10, 10, 60, 10)).toBe(false);
    });
});

describe('正文灯箱主控制器生命周期（linkedom）', () => {
    let imgs: HTMLImageElement[];

    beforeEach(() => {
        FakeImage.instances = [];
        FakeImage.autoLoad = true;
        ({ imgs } = setupDom());
        stubRafAndTimers();
    });

    afterEach(() => {
        barrel.resetLightbox();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('openLightbox 建 FLIP 打开、隐藏原图、切图与键盘导航同步 data-lb-source', async () => {
        barrel.openLightbox(imgs[1]);
        await vi.advanceTimersByTimeAsync(350);
        expect(barrel.isLightboxOpen()).toBe(true);
        const root = document.querySelector('.lb') as HTMLElement;
        expect(root).toBeTruthy();
        expect(document.querySelectorAll('.lb')).toHaveLength(1);
        expect(document.documentElement.classList.contains('lb-open')).toBe(true);
        expect(imgs[1].getAttribute('data-lb-source')).toBe('hidden');
        expect(root.querySelector('.lb-count')?.textContent).toBe('2 / 3');

        window.dispatchEvent(makeEvent('keydown', { key: 'ArrowRight' }));
        expect(root.querySelector('.lb-count')?.textContent).toBe('3 / 3');
        expect(imgs[2].getAttribute('data-lb-source')).toBe('hidden');
        expect(imgs[1].hasAttribute('data-lb-source')).toBe(false);

        (root.querySelector('.lb-nav.is-next') as HTMLButtonElement).click();
        expect(root.querySelector('.lb-count')?.textContent).toBe('1 / 3');
        expect(imgs[0].getAttribute('data-lb-source')).toBe('hidden');

        window.dispatchEvent(makeEvent('keydown', { key: 'Home' }));
        expect(root.querySelector('.lb-count')?.textContent).toBe('1 / 3');
        window.dispatchEvent(makeEvent('keydown', { key: 'End' }));
        expect(root.querySelector('.lb-count')?.textContent).toBe('3 / 3');

        window.dispatchEvent(makeEvent('keydown', { key: 'Escape' }));
        expect(barrel.isLightboxOpen()).toBe(false);
        expect(document.documentElement.classList.contains('lb-open')).toBe(false);
        await vi.advanceTimersByTimeAsync(300);
        expect(root.hidden).toBe(true);
        expect(imgs.every((img) => !img.hasAttribute('data-lb-source'))).toBe(true);
    });

    it('双击放大与 Esc 关闭后清理缩放类与帧内联样式，close 幂等', async () => {
        barrel.openLightbox(imgs[0]);
        await vi.advanceTimersByTimeAsync(350);
        const root = document.querySelector('.lb') as HTMLElement;
        const frame = root.querySelector('.lb-frame') as HTMLElement;
        frame.dispatchEvent(makeEvent('dblclick', { clientX: 200, clientY: 150 }));
        expect(root.classList.contains('is-zoomed')).toBe(true);
        expect(frame.style.transform).toContain('scale(2.5000)');

        barrel.close();
        expect(barrel.isLightboxOpen()).toBe(false);
        barrel.close(); // 重复 close 不抛错
        await vi.advanceTimersByTimeAsync(300);
        expect(root.classList.contains('is-zoomed')).toBe(false);
        expect(frame.style.transform).toBe('');
    });

    it('双轴触控手势：横滑切图、纵滑下拉关闭、放大态单指平移', async () => {
        barrel.openLightbox(imgs[0]);
        await vi.advanceTimersByTimeAsync(350);
        const root = document.querySelector('.lb') as HTMLElement;
        const frame = root.querySelector('.lb-frame') as HTMLElement;

        // 纵向手势（下拉 120px，纵轴锁定）→ 松手触发 dragY 关闭路径
        root.dispatchEvent(makeEvent('touchstart', { touches: [{ clientX: 100, clientY: 100 }] }));
        root.dispatchEvent(makeEvent('touchmove', { touches: [{ clientX: 104, clientY: 230 }] }));
        expect(root.classList.contains('is-dragging')).toBe(true);
        expect(root.style.opacity).not.toBe('');
        root.dispatchEvent(makeEvent('touchend', {
            target: frame,
            changedTouches: [{ clientX: 104, clientY: 230 }]
        }));
        expect(barrel.isLightboxOpen()).toBe(false);
        await vi.advanceTimersByTimeAsync(300);

        // 重新打开后横滑切图
        barrel.openLightbox(imgs[0]);
        await vi.advanceTimersByTimeAsync(350);
        root.dispatchEvent(makeEvent('touchstart', { touches: [{ clientX: 200, clientY: 150 }] }));
        root.dispatchEvent(makeEvent('touchmove', { touches: [{ clientX: 60, clientY: 155 }] }));
        expect(root.querySelector('.lb-stage')?.getAttribute('style')).toContain('translate3d(-140.0px');
        root.dispatchEvent(makeEvent('touchend', {
            target: frame,
            changedTouches: [{ clientX: 60, clientY: 155 }]
        }));
        expect(root.querySelector('.lb-count')?.textContent).toBe('2 / 3');
    });

    it('高清加载失败回退清晰缩略图，astro:before-swap 与游离节点清理彻底', async () => {
        FakeImage.autoLoad = false;
        barrel.openLightbox(imgs[0]);
        await vi.advanceTimersByTimeAsync(180);
        const root = document.querySelector('.lb') as HTMLElement;
        // 找到加载当前高清图的 Image（src 为 hd-0）
        const loader = FakeImage.instances.find((item) => item.src.includes('hd-0'));
        expect(loader).toBeTruthy();
        loader!.triggerError();
        const thumb = root.querySelector('.lb-thumb') as HTMLImageElement;
        expect(thumb.hidden).toBe(false);
        expect(thumb.classList.contains('is-clear')).toBe(true);

        // SPA 换页触发 astro:before-swap → 自动 resetLightbox
        document.dispatchEvent(makeEvent('astro:before-swap'));
        expect(barrel.isLightboxOpen()).toBe(false);
        expect(document.querySelectorAll('.lb')).toHaveLength(0);
        expect(document.documentElement.classList.contains('lb-open')).toBe(false);
        expect(imgs[0].hasAttribute('data-lb-source')).toBe(false);

        // 游离 .lb 节点被移除后 cleanupDetachedLightbox 清理内部引用，下次 open 重新建 DOM
        barrel.openLightbox(imgs[2]);
        expect(document.querySelectorAll('.lb')).toHaveLength(1);
        (document.querySelector('.lb') as HTMLElement).remove();
        barrel.cleanupDetachedLightbox();
        expect(barrel.isLightboxOpen()).toBe(false);
        barrel.openLightbox(imgs[0]);
        expect(document.querySelectorAll('.lb')).toHaveLength(1);
        expect(barrel.isLightboxOpen()).toBe(true);
    });
});
