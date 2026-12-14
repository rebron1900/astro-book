import { describe, expect, it } from 'vitest';

import {
    bindSlidePlaceholder,
    clearSlidePlaceholder,
    placeholderDone,
    syncSlidePlaceholder,
    type SlidePlaceholderLayer
} from '../../src/lib/client/lightbox/slide-placeholder';

type FakeImg = SlidePlaceholderLayer['img'] & { fire: (type: 'load') => void; loaded: boolean };

const makeLayer = (backgroundImage = '', complete = false, naturalWidth = 0) => {
    const listeners = new Map<string, Array<() => void>>();
    const el = { style: { backgroundImage } };
    const img: FakeImg = {
        complete,
        naturalWidth,
        loaded: false,
        addEventListener: (type, listener) => {
            listeners.set(type, [...(listeners.get(type) || []), listener]);
        },
        fire: (type) => {
            img.loaded = type === 'load';
            for (const listener of listeners.get(type) || []) listener();
        }
    };
    const layer = { el, img } as SlidePlaceholderLayer & { el: typeof el; img: FakeImg };
    return { layer, el, img };
};

describe('灯箱切图占位图的撤场', () => {
    it('成图就绪判定：complete 且 naturalWidth > 0 才算好', () => {
        expect(placeholderDone({ complete: true, naturalWidth: 1200 })).toBe(true);
        expect(placeholderDone({ complete: true, naturalWidth: 0 })).toBe(false);
        expect(placeholderDone({ complete: false, naturalWidth: 1200 })).toBe(false);
    });

    it('清空内联占位图，返回是否真的清掉了', () => {
        const { layer, el } = makeLayer('url("data:image/png;base64,xx")');
        expect(clearSlidePlaceholder(layer)).toBe(true);
        expect(el.style.backgroundImage).toBe('');
        expect(clearSlidePlaceholder(layer)).toBe(false);
    });

    it('成图 load 之后撤掉占位（切图后不再有 padding 外溢的硬边）', () => {
        const { layer, el, img } = makeLayer('url("data:image/png;base64,xx")');
        bindSlidePlaceholder(layer);
        expect(el.style.backgroundImage).not.toBe('');
        img.complete = true;
        img.naturalWidth = 800;
        img.fire('load');
        expect(el.style.backgroundImage).toBe('');
    });

    it('命中缓存（已经 complete）时绑定即刻撤掉占位，不等 load', () => {
        const { layer, el } = makeLayer('url("data:image/png;base64,xx")', true, 640);
        bindSlidePlaceholder(layer);
        expect(el.style.backgroundImage).toBe('');
    });

    it('还没加载完时保留占位垫底', () => {
        const { layer, el, img } = makeLayer('url("data:image/png;base64,xx")');
        expect(syncSlidePlaceholder(layer)).toBe(false);
        expect(el.style.backgroundImage).not.toBe('');
        img.complete = true;
        img.naturalWidth = 640;
        expect(syncSlidePlaceholder(layer)).toBe(true);
        expect(el.style.backgroundImage).toBe('');
    });

    it('每层独立：撤掉一层不影响另一层还在垫底的占位', () => {
        const first = makeLayer('url("data:image/png;base64,aa")', true, 800);
        const second = makeLayer('url("data:image/png;base64,bb")');
        for (const item of [first, second]) bindSlidePlaceholder(item.layer);
        expect(first.el.style.backgroundImage).toBe('');
        expect(second.el.style.backgroundImage).not.toBe('');
    });
});
