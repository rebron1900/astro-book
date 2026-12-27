import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { themes } from '../../src/config/theme';
import { SEASONAL_REGISTRY } from '../../src/seasonal/config';
import changeThemeModule from '../../src/lib/client/theme';

function createClassList(initial: string[]) {
    const set = new Set(initial);
    return {
        add: (...names: string[]) => names.forEach((n) => set.add(n)),
        remove: (...names: string[]) => names.forEach((n) => set.delete(n)),
        contains: (name: string) => set.has(name),
        toString: () => Array.from(set).join(' ')
    };
}

function createStorage(initial: Record<string, string> = {}) {
    const data: Record<string, string> = { ...initial };
    return new Proxy(data, {
        get(target, prop: string) {
            if (prop === 'getItem') return (k: string) => (k in target ? target[k] : null);
            if (prop === 'setItem') return (k: string, v: string) => { target[k] = String(v); };
            if (prop === 'removeItem') return (k: string) => { delete target[k]; };
            return target[prop];
        },
        set(target, prop: string, value) {
            target[prop] = String(value);
            return true;
        }
    }) as Record<string, string> & Storage;
}

function setupDom(initialClasses: string[], localInit: Record<string, string>, dark = false) {
    const classList = createClassList(initialClasses);
    const dataset: Record<string, string> = {};
    const root = {
        classList,
        dataset,
        setAttribute: (key: string, value: string) => {
            if (key === 'data-theme') dataset.theme = value;
            else root.dataset[key] = value;
        }
    };
    const localStorage = createStorage(localInit);
    const sessionStorage = createStorage();
    const windowObj = { matchMedia: () => ({ matches: dark }) };
    return { root, localStorage, sessionStorage, windowObj };
}

function runHeadInline(dom: ReturnType<typeof setupDom>) {
    const headSource = readFileSync('src/components/islands/Head.astro', 'utf8');
    const start = headSource.indexOf('    const changeTheme = () => {');
    const end = headSource.indexOf('    changeTheme();', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = headSource.slice(start, end + '    changeTheme();'.length);

    const defaultSeasonalTheme = '';
    const seasonalThemeDesc = '';
    const defaultSeasonalUntilMs = 0;
    const seasonalManualKey = 'seasonalManualTheme';
    const themeTypeMap = Object.fromEntries(themes.map((item) => [item.name, item.type]));
    const themeDescMap = Object.fromEntries(themes.map((item) => [item.name, item.desc]));
    const knownThemeClasses = Array.from(
        new Set([...themes.map((item) => item.name), ...Object.values(SEASONAL_REGISTRY).map((item) => item.theme.name)])
    );

    const fn = new Function(
        'defaultSeasonalTheme',
        'seasonalThemeDesc',
        'defaultSeasonalUntilMs',
        'seasonalManualKey',
        'themeTypeMap',
        'themeDescMap',
        'knownThemeClasses',
        'window',
        'document',
        'localStorage',
        'sessionStorage',
        body
    );
    fn(
        defaultSeasonalTheme,
        seasonalThemeDesc,
        defaultSeasonalUntilMs,
        seasonalManualKey,
        themeTypeMap,
        themeDescMap,
        knownThemeClasses,
        dom.windowObj,
        { documentElement: dom.root },
        dom.localStorage,
        dom.sessionStorage
    );
}

describe('季节主题下线与 localStorage 残留兜底', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-28T07:30:00+08:00'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    for (const [label, run] of [
        ['Head.astro 内联脚本', runHeadInline],
        ['theme.ts 模块', (dom: ReturnType<typeof setupDom>) => {
            vi.stubGlobal('window', dom.windowObj);
            vi.stubGlobal('document', { documentElement: dom.root });
            vi.stubGlobal('localStorage', dom.localStorage);
            vi.stubGlobal('sessionStorage', dom.sessionStorage);
            changeThemeModule();
        }]
    ] as const) {
        describe(label, () => {
            it('localStorage.theme 残留 christmas 时回落 auto，并清理 christmas 类、同步 name/themetype', () => {
                const dom = setupDom(['christmas', 'brand-watching'], { theme: 'christmas', name: '圣诞夜', themetype: 'dark' }, false);
                run(dom);
                expect(dom.root.dataset.theme).toBe('auto');
                expect(dom.root.dataset.themeType).toBe('light');
                expect(dom.root.dataset.activeThemeLabel).toBe('自适应');
                expect(dom.root.classList.contains('christmas')).toBe(false);
                expect(dom.root.classList.contains('brand-watching')).toBe(true);
                expect(dom.localStorage.theme).toBe('auto');
                expect(dom.localStorage.name).toBe('自适应');
                expect(dom.localStorage.themetype).toBe('light');
            });

            it('系统暗色下残留 christmas 回落 auto，themeType 解析为 dark', () => {
                const dom = setupDom(['christmas'], { theme: 'christmas', name: '圣诞夜' }, true);
                run(dom);
                expect(dom.root.dataset.theme).toBe('auto');
                expect(dom.root.dataset.themeType).toBe('dark');
                expect(dom.localStorage.themetype).toBe('dark');
            });

            it('正常主题（雅余黄 yayu / 极夜黑 dark）与自适应 auto 不受影响', () => {
                const yayu = setupDom([], { theme: 'yayu', name: '雅余黄', themetype: 'dark' });
                run(yayu);
                expect(yayu.root.dataset.theme).toBe('yayu');
                expect(yayu.root.classList.contains('yayu')).toBe(true);
                expect(yayu.localStorage.theme).toBe('yayu');
                expect(yayu.localStorage.name).toBe('雅余黄');

                const dark = setupDom([], { theme: 'dark', name: '极夜黑' });
                run(dark);
                expect(dark.root.dataset.theme).toBe('dark');
                expect(dark.root.dataset.themeType).toBe('dark');
                expect(dark.root.classList.contains('dark')).toBe(true);

                const auto = setupDom(['light'], { theme: 'auto', name: '自适应' }, false);
                run(auto);
                expect(auto.root.dataset.theme).toBe('auto');
                expect(auto.root.classList.contains('light')).toBe(false);
                expect(auto.root.classList.contains('auto')).toBe(false);
            });
        });
    }
});
