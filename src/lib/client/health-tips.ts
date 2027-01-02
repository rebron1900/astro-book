/**
 * 健康卡右上角分数角标的 tooltip。
 *
 * 走全站同一套 tippy（createTippy + appendTo body，外观来自全局 .tippy-box），
 * 和阅读划线、影视集数面板一致，不再用浏览器原生 title（样式不可控、移动端也没有）。
 *
 * 角标是纯展示元素：悬停 / 键盘聚焦时按需建实例并立刻 show。预建实例会被
 * tippy.ts 的 astro:before-swap → destroyAllTippy() 在换页时清掉，懒建就没有这个时机问题；
 * 无限滚动新插入的卡片也由 document 上的事件委托自动覆盖，不用重新扫描。
 *
 * 由 List.astro 通过 onPageLoad 挂载。
 */
import type { Instance } from 'tippy.js';
import { createTippy } from './tippy';
import { afterTransition, isTabGlideActive } from './idle';

type Host = HTMLElement & { _tippy?: Instance };

const SELECTOR = '.health-badge';
const BOOTSTRAP = '__healthTips';
type GlobalWithTips = typeof globalThis & { [BOOTSTRAP]?: boolean };

/** tippy 销毁时会 delete 元素上的 _tippy，自己留一份引用用来判断是否需要重建。 */
const owned = new WeakMap<HTMLElement, Instance>();

function contentFor(el: Host): HTMLElement | null {
    const detail = el.dataset.healthTip ?? '';
    if (!detail) return null;

    // detail 形如「63 分 · 静息心率 33/35 · HRV 10/15」：第一段是总分，其余是各项得分。
    // 拆成「标题行 + 逐项一行」，比一整行用中点串起来好读；纯 textContent 构建，不拼 HTML。
    const [score, ...items] = detail.split(' · ');
    const wrap = document.createElement('div');
    wrap.className = 'health-tip';

    const head = document.createElement('p');
    head.className = 'health-tip-head';
    const title = el.dataset.healthTipTitle ?? '';
    head.textContent = [title, score].filter(Boolean).join(' · ');
    wrap.appendChild(head);

    if (items.length) {
        const list = document.createElement('ul');
        list.className = 'health-tip-list';
        items.forEach((item) => {
            const li = document.createElement('li');
            li.textContent = item;
            list.appendChild(li);
        });
        wrap.appendChild(list);
    }
    return wrap;
}

function ensure(el: Host): Instance | null {
    const existing = el._tippy ?? owned.get(el);
    if (existing && !existing.state.isDestroyed) return existing;

    const content = contentFor(el);
    if (!content) return null;

    el.setAttribute('tabindex', '0');
    const [instance] = createTippy(el, {
        content: () => content.cloneNode(true) as HTMLElement,
        theme: 'auto',
        appendTo: () => document.body,
        maxWidth: 'min(18rem, 92vw)',
        interactive: false,
        trigger: 'manual',
        offset: [0, 6]
    });
    if (instance) owned.set(el, instance);
    return instance ?? null;
}

function targetOf(event: Event): Host | null {
    const node = event.target;
    if (!(node instanceof Element)) return null;
    return node.closest<Host>(SELECTOR);
}

function bootstrap(): void {
    const g = globalThis as GlobalWithTips;
    if (g[BOOTSTRAP]) return;
    g[BOOTSTRAP] = true;

    const HOVER_DELAY_MS = 240;
    const pending = new WeakMap<Host, ReturnType<typeof setTimeout>>();

    const cancelPending = (el: Host) => {
        const timer = pending.get(el);
        if (timer !== undefined) {
            clearTimeout(timer);
            pending.delete(el);
        }
    };

    const showNow = (event: Event) => {
        const el = targetOf(event);
        if (!el) return;
        cancelPending(el);
        ensure(el)?.show();
    };

    const showDelayed = (event: Event) => {
        const el = targetOf(event);
        if (!el) return;
        const from = (event as PointerEvent).relatedTarget;
        if (from instanceof Node && el.contains(from)) return;
        cancelPending(el);
        pending.set(
            el,
            setTimeout(() => {
                pending.delete(el);
                if (el.isConnected) ensure(el)?.show();
            }, HOVER_DELAY_MS)
        );
    };

    const hide = (event: Event) => {
        const el = targetOf(event);
        if (!el) return;
        const next = (event as PointerEvent | FocusEvent).relatedTarget;
        if (next instanceof Node && el.contains(next)) return;
        cancelPending(el);
        (el._tippy ?? owned.get(el))?.hide();
    };

    document.addEventListener('pointerover', showDelayed);
    document.addEventListener('pointerout', hide);
    document.addEventListener('focusin', showNow);
    document.addEventListener('focusout', hide);

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        document.querySelectorAll<Host>(SELECTOR).forEach((el) => {
            cancelPending(el);
            const inst = el._tippy ?? owned.get(el);
            if (inst?.state.isVisible) inst.hide();
        });
    });

    // 只为键盘可达性打标记（不建实例）；合并 DOM 变更并在主 Tab 滑行期间让帧
    let markRaf = 0;
    let cancelMarkWait: (() => void) | null = null;
    const scheduleMark = () => {
        if (isTabGlideActive()) {
            if (cancelMarkWait) return;
            cancelMarkWait = afterTransition(() => {
                cancelMarkWait = null;
                mark();
            });
            return;
        }
        if (markRaf) return;
        markRaf = requestAnimationFrame(() => {
            markRaf = 0;
            mark();
        });
    };
    scheduleMark();
    document.addEventListener('astro:after-swap', scheduleMark);

    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(scheduleMark);
    const start = () => observer.observe(document.body, { childList: true, subtree: true });
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
}

function mark(root: ParentNode = document): void {
    root.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    });
}

/** 由 List.astro 通过 onPageLoad 调用；引导器常驻，每次导航补打键盘可达性标记。 */
export function initHealthTips(): () => void {
    bootstrap();
    mark();
    return () => {};
}
