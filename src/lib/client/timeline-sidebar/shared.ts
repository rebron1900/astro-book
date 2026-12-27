import type { Props } from 'tippy.js';
import { DEFAULT_DELAY, type ScopedTippyPool } from '../tippy';

export function shuffleArray<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

/** 读取数据池 JSON：优先容器内脚本，找不到时回退到页面共享单份数据池（适配 emitDataPool=false 抽屉）。 */
export function parseJsonScript<T>(scope: ParentNode, selector: string): T | null {
    const scriptEl =
        scope.querySelector<HTMLScriptElement>(selector) ?? document.querySelector<HTMLScriptElement>(selector);
    if (!scriptEl) return null;
    try {
        return JSON.parse(scriptEl.textContent || '[]') as T;
    } catch {
        return null;
    }
}

export function attachScopedTips(
    pool: ScopedTippyPool,
    selector: string,
    options: Partial<Props>
): void {
    if (!document.querySelector(selector)) return;
    const merged: Partial<Props> = options.delay === undefined ? { delay: DEFAULT_DELAY, ...options } : options;
    pool.create(selector, merged);
}

export interface TabGroupOptions {
    tabListSelector: string;
    tabSelector: string;
    getTabKey: (btn: HTMLButtonElement) => string | undefined;
    onSelect?: (key: string) => void;
}

export function bindTabGroup(
    section: HTMLElement,
    options: TabGroupOptions,
    signal: AbortSignal
): void {
    const tabList = section.querySelector<HTMLElement>(options.tabListSelector);
    const tabBtns = Array.from(section.querySelectorAll<HTMLButtonElement>(options.tabSelector));
    const panels = Array.from(section.querySelectorAll<HTMLElement>('[data-pref-panel]'));
    if (!tabBtns.length || !panels.length) return;

    const selectTab = (key: string) => {
        section.dataset.pref = key;
        const idx = tabBtns.findIndex((b) => options.getTabKey(b) === key);
        if (tabList && idx >= 0) tabList.style.setProperty('--tab-idx', String(idx));
        tabBtns.forEach((b) => {
            const on = options.getTabKey(b) === key;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        panels.forEach((p) => {
            p.hidden = p.dataset.prefPanel !== key;
        });
        options.onSelect?.(key);
    };

    tabBtns.forEach((btn) => {
        btn.addEventListener(
            'click',
            () => {
                const key = options.getTabKey(btn);
                if (key) selectTab(key);
            },
            { signal }
        );
    });
}
