import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAmbient } from '../../src/lib/client/lightbox/ambient';
import type { PhotoItem } from '../../src/lib/photos/types';

/** 只实现 ambient.ts 用到的那几个成员的最小图层替身。 */
class FakeLayer {
    hidden = true;
    src = '';
    className = '';
    offsetWidth = 0;
    readonly classList = {
        add: (name: string) => {
            if (!this.className.split(' ').includes(name)) this.className = `${this.className} ${name}`.trim();
        },
        remove: (...names: string[]) => {
            const drop = new Set(names);
            this.className = this.className
                .split(' ')
                .filter((name) => name && !drop.has(name))
                .join(' ');
        },
        contains: (name: string) => this.className.split(' ').includes(name)
    };
    readonly style: Record<string, string> = {};
    removeAttribute = (name: string) => {
        if (name === 'src') this.src = '';
    };
    decode = () => Promise.resolve();
}

const layer = () => new FakeLayer() as unknown as HTMLImageElement & FakeLayer;

const photo = (id: string, hash = 'AQAAAA=='): PhotoItem =>
    ({ id, thumbHash: hash, thumbUrl: `https://cdn.test.com/${id}.webp`, dominantColor: `#${id}` }) as unknown as PhotoItem;

const styleOf = (node: HTMLImageElement) => (node as unknown as FakeLayer).style;

describe('灯箱氛围背景的切图状态机', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        // ambient.ts 用 window.setTimeout 淡入；node 环境需要桩，调用时再取全局（即被 mock 的计时器）
        vi.stubGlobal('window', { setTimeout: (fn: () => void, ms = 0) => setTimeout(fn, ms) });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('首屏淡入后新层当值，另一层隐藏且不保留 src', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(0);
        expect(ambient.state().phase).toBe('busy');
        await vi.advanceTimersByTimeAsync(440);
        expect(ambient.state()).toEqual({ phase: 'ready', base: 0 });
        expect(a.hidden).toBe(false);
        expect((a as unknown as FakeLayer).classList.contains('is-current')).toBe(true);
        expect(b.hidden).toBe(true);
        expect(b.src).toBe('');
    });

    it('切图后旧层立即被隐藏并清空 src：合成层里不会留着上一张的纹理', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(440);
        ambient.show(photo('2'));
        await vi.advanceTimersByTimeAsync(440);
        expect(ambient.state()).toEqual({ phase: 'ready', base: 1 });
        expect(b.hidden).toBe(false);
        expect(b.src).toContain('data:image/');
        expect(a.hidden).toBe(true);
        expect(a.src).toBe('');
        expect((a as unknown as FakeLayer).classList.contains('is-current')).toBe(false);
        expect((b as unknown as FakeLayer).classList.contains('is-current')).toBe(true);
    });

    it('淡入期间连续切图只保留最后一张，并在本轮结束后补播', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(440);
        ambient.show(photo('2'));
        await vi.advanceTimersByTimeAsync(100);
        ambient.show(photo('3'));
        ambient.show(photo('4'));
        // 本轮淡入结束：补播队列里的最后一张
        await vi.advanceTimersByTimeAsync(400);
        expect(ambient.state().phase).toBe('busy');
        await vi.advanceTimersByTimeAsync(440);
        expect(ambient.state().phase).toBe('ready');
        const current = [a, b].find((node) => (node as unknown as FakeLayer).classList.contains('is-current'));
        expect(current).toBeTruthy();
        expect(styleOf(current as HTMLImageElement).backgroundColor).toBe('#4');
    });

    it('没有可用图源时保留旧背景，不空播一层', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(440);
        const blank = { id: 'x', thumbHash: '', thumbUrl: '', dominantColor: '' } as unknown as PhotoItem;
        ambient.show(blank);
        await vi.advanceTimersByTimeAsync(440);
        expect(ambient.state()).toEqual({ phase: 'ready', base: 0 });
        expect(a.hidden).toBe(false);
        // 空图源不占用新层：它被收回（hidden）且没有 src，旧层继续当值
        expect(b.hidden).toBe(true);
        expect(b.src).toBe('');
        expect((a as unknown as FakeLayer).classList.contains('is-current')).toBe(true);
    });

    it('淡入中立即切图（instant）会作废旧定时器，不会把背景再切回去', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(440);
        expect(ambient.state()).toEqual({ phase: 'ready', base: 0 });
        // 第二张开始淡入：b 成为 incoming，定时器 T 排入
        ambient.show(photo('2'));
        await vi.advanceTimersByTimeAsync(100);
        // 不等淡入结束，连续两次立即切图：b → a，最终 a 当值
        ambient.show(photo('3'), true);
        ambient.show(photo('4'), true);
        expect(ambient.state()).toEqual({ phase: 'ready', base: 0 });
        // T 到点：旧轮次必须已失效，否则它会 promote 回 b，把 a 收掉
        await vi.advanceTimersByTimeAsync(1000);
        expect(ambient.state()).toEqual({ phase: 'ready', base: 0 });
        expect(a.hidden).toBe(false);
        expect((a as unknown as FakeLayer).classList.contains('is-current')).toBe(true);
        expect(b.hidden).toBe(true);
    });

    it('缩略图解码失败后的重试期间切了图，旧回调不再改写状态', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(440);

        // 第二张：两次解码都失败（ThumbHash 微图 → 缩略图重试）
        const rejecters: Array<(error: unknown) => void> = [];
        (b as unknown as FakeLayer).decode = () =>
            new Promise((_resolve, reject) => {
                rejecters.push(reject);
            });
        ambient.show(photo('2'));
        expect(rejecters.length).toBe(1);
        rejecters[0](new Error('decode fail'));
        await Promise.resolve();
        await Promise.resolve();
        expect(rejecters.length).toBe(2);

        // 重试还悬着时用户直接打开了下一张
        ambient.show(photo('3'), true);
        const settled = ambient.state();
        rejecters[1](new Error('retry fail'));
        await Promise.resolve();
        await Promise.resolve();
        expect(ambient.state()).toEqual(settled);
    });

    it('reset 收掉两层并清空 src / 过渡', async () => {
        const a = layer();
        const b = layer();
        const ambient = createAmbient([a, b]);
        ambient.show(photo('1'));
        await vi.advanceTimersByTimeAsync(440);
        ambient.reset();
        expect(ambient.state()).toEqual({ phase: 'idle' });
        for (const node of [a, b]) {
            expect(node.hidden).toBe(true);
            expect(node.src).toBe('');
            expect(styleOf(node).opacity).toBe('');
            expect(styleOf(node).transition).toBe('');
        }
    });
});

describe('氛围背景样式不再使用滤镜合成层（移动端切图断层回归守卫）', () => {
    const scss = readFileSync(new URL('../../src/styles/pages/photos/lightbox/_stage-properties.scss', import.meta.url), 'utf8') +
        '\n' + readFileSync(new URL('../../src/styles/pages/photos/lightbox/_stage-image-nav.scss', import.meta.url), 'utf8') +
        '\n' + readFileSync(new URL('../../src/styles/pages/photos/lightbox/_stage-controls.scss', import.meta.url), 'utf8');

    const ruleBody = (selector: string): string => {
        const start = scss.indexOf(`${selector} {`);
        expect(start).toBeGreaterThan(-1);
        return scss.slice(start, scss.indexOf('}', start));
    };

    it('.plb-ambient-layer 不再带 filter / 放大 transform / will-change', () => {
        const body = ruleBody('.plb-ambient-layer');
        expect(body).not.toMatch(/filter:/);
        expect(body).not.toMatch(/(?<!-)\btransform:/);
        expect(body).not.toMatch(/will-change/);
        expect(body).toMatch(/object-fit: cover/);
    });

    it('.plb-ambient 不再用 contain: paint + 负 inset 藏模糊边缘', () => {
        const body = ruleBody('.plb-ambient');
        expect(body).not.toMatch(/contain:/);
        expect(body).toMatch(/inset: 0;/);
        expect(body).toMatch(/overflow: hidden/);
    });

    it('.plb-slide 的 ThumbHash 占位按 content-box 绘制，不外溢到 1.5rem 留白', () => {
        const body = ruleBody('.plb-slide');
        expect(body).toMatch(/background-size: contain/);
        expect(body).toMatch(/background-origin: content-box/);
        expect(body).toMatch(/background-clip: content-box/);
    });
});
