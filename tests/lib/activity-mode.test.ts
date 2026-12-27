import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { ACTIVITY_MODE_EVENT } from '../../src/lib/client/activity';

const tippyMocks = vi.hoisted(() => ({
    destroy: vi.fn(),
    hide: vi.fn(),
    instances: [] as Array<{ state: { isDestroyed: boolean }; destroy: () => void; hide: () => void }>
}));

vi.mock('../../src/lib/client/tippy', () => ({
    createTippy: vi.fn(() => tippyMocks.instances)
}));

import initActivityMode from '../../src/lib/client/activity-mode';

describe('initActivityMode 双模式状态与清理', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        tippyMocks.destroy.mockClear();
        tippyMocks.hide.mockClear();
        tippyMocks.instances = [
            { state: { isDestroyed: false }, destroy: tippyMocks.destroy, hide: tippyMocks.hide },
            { state: { isDestroyed: false }, destroy: tippyMocks.destroy, hide: tippyMocks.hide }
        ];

        const dom = parseHTML(`<!doctype html><html><body>
            <article class="activity-page" data-activity-mode="exercise">
                <div class="act-switch">
                    <button class="act-switch-btn" data-act-mode="exercise" aria-pressed="true">运动</button>
                    <button class="act-switch-btn" data-act-mode="footprint" aria-pressed="false">足迹</button>
                </div>
                <div class="ex-map-sentinel"></div>
                <div class="ex-map-hero" style="height:400px"></div>
                <div class="act-fp-sentinel"></div>
                <div class="ex-fp-map-wrap" style="height:300px"></div>
            </article>
            <div class="act-bar-row" data-tip-places='[{"id":"p1","name":"成都"}]' data-tip-title="四川"></div>
        </body></html>`);
        const win = dom.window as unknown as Window & typeof globalThis;
        (win as unknown as { matchMedia: (q: string) => unknown }).matchMedia = () => ({
            matches: false,
            addEventListener() {},
            removeEventListener() {}
        });
        // linkedom 未实现 offsetHeight 测量与完整 rect 布局，补一个非零 rect
        dom.document.querySelectorAll('div').forEach((el) => {
            const isHero = el.classList.contains('ex-map-hero');
            (el as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect = () => ({
                top: 0,
                bottom: 10,
                left: 0,
                right: 100,
                width: 100,
                height: isHero ? 400 : 300
            });
        });
        vi.stubGlobal('window', win);
        vi.stubGlobal('document', dom.document);
        vi.stubGlobal('CustomEvent', win.CustomEvent);
        vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => setTimeout(() => cb(Date.now()), 16) as unknown as number);
        vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('切换保留 data-activity-mode 契约与广播，cleanup 清理监听、RAF/计时器、内联高度与 tippy', () => {
        const modes: string[] = [];
        const onMode = (event: Event) => modes.push((event as CustomEvent<{ mode: string }>).detail.mode);
        document.addEventListener(ACTIVITY_MODE_EVENT, onMode);

        const page = document.querySelector<HTMLElement>('.activity-page')!;
        const buttons = page.querySelectorAll<HTMLButtonElement>('.act-switch-btn');
        const cleanup = initActivityMode();
        // 首次挂载广播一次当前模式
        expect(modes).toEqual(['exercise']);

        buttons[1].click();
        expect(page.getAttribute('data-activity-mode')).toBe('footprint');
        expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
        expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
        expect(modes.at(-1)).toBe('footprint');

        // 非法 data-act-mode 收敛到 exercise，保留 CSS 契约值合法
        const bad = document.createElement('button');
        bad.className = 'act-switch-btn';
        bad.dataset.actMode = 'not-a-mode';
        document.body.append(bad);
        bad.click();
        expect(page.getAttribute('data-activity-mode')).toBe('exercise');

        // 再次切到足迹并推进到高度过渡中段，让元素带上临时 inline block-size / overflow
        buttons[1].click();
        vi.advanceTimersByTime(20);
        const wrap = document.querySelector<HTMLElement>('.ex-fp-map-wrap')!;
        expect(wrap.getAttribute('style') || '').toContain('block-size:');
        cleanup();
        expect(wrap.getAttribute('style') || '').not.toContain('block-size');
        expect(wrap.style.transition || '').toBe('');
        expect(wrap.style.overflow || '').toBe('');
        expect(wrap.classList.contains('is-measuring-height')).toBe(false);
        expect(tippyMocks.destroy).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);

        // 清理后点击不再改变模式
        buttons[0].click();
        expect(page.getAttribute('data-activity-mode')).toBe('footprint');
        document.removeEventListener(ACTIVITY_MODE_EVENT, onMode);
    });
});
