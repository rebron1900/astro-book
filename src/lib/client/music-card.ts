/**
 * 时间线「音乐」卡片交互：
 * - 方案 E 今日歌单：默认露 2 首，点「展开其余」按实际高度过渡展开（上限 292px，超出内部滚动）；
 * - 所有带 data-music-tip 的曲目行 / 封面悬停或聚焦时弹出 tippy mini 播放器（懒建实例，长歌单也不吃实例上限）。
 */
import type { Instance } from 'tippy.js';
import { createTippy } from './tippy';
import { buildMiniPlayer, tipDataFromElement } from './music-player';

const COLLAPSED_COUNT = 2;
const MAX_EXPANDED_REM = 18.25; // 292px @ 16px root；用 rem 跟随全站根字号

function measure(card: HTMLElement) {
    const grid = card.querySelector<HTMLElement>('[data-music-grid]');
    const wrap = card.querySelector<HTMLElement>('[data-music-collapse]');
    if (!grid || !wrap) return null;
    const rows = Array.from(grid.querySelectorAll<HTMLElement>('.music-row'));
    const full = grid.scrollHeight;
    let collapsed = 0;
    if (rows.length) {
        const cols = (getComputedStyle(grid).gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean).length;
        const visible = Math.min(cols >= 2 ? COLLAPSED_COUNT : 1, rows.length);
        const gridTop = grid.getBoundingClientRect().top;
        let bottom = gridTop;
        for (let i = 0; i < visible; i += 1) bottom = Math.max(bottom, rows[i].getBoundingClientRect().bottom);
        collapsed = Math.ceil(bottom - gridTop);
    }
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const maxExpanded = Math.round(MAX_EXPANDED_REM * rootPx);
    return { full, collapsed, expanded: Math.min(full, maxExpanded), scrollable: full > maxExpanded + 1 };
}

function applyCollapse(card: HTMLElement, animate: boolean) {
    const wrap = card.querySelector<HTMLElement>('[data-music-collapse]');
    const btn = card.querySelector<HTMLButtonElement>('[data-music-more]');
    if (!wrap || !btn) return;
    const geo = measure(card);
    if (!geo) return;
    const expanded = btn.getAttribute('aria-expanded') === 'true';
    const target = expanded ? geo.expanded : geo.collapsed;
    const shouldScroll = expanded && geo.scrollable;
    const timers = (card as HTMLElement & { _musicScrollTimer?: number })._musicScrollTimer;
    if (timers) window.clearTimeout(timers);
    if (!animate) {
        const prev = wrap.style.transition;
        wrap.style.transition = 'none';
        wrap.style.maxHeight = `${target}px`;
        wrap.classList.toggle('can-scroll', shouldScroll);
        void wrap.offsetHeight;
        wrap.style.transition = prev;
        return;
    }
    wrap.classList.remove('can-scroll');
    if (shouldScroll) {
        (card as HTMLElement & { _musicScrollTimer?: number })._musicScrollTimer = window.setTimeout(() => {
            if (btn.getAttribute('aria-expanded') === 'true') wrap.classList.add('can-scroll');
        }, 390);
    }
    wrap.style.maxHeight = `${target}px`;
}

export function initMusicCards(): (() => void) | void {
    if (!document.querySelector('[data-music-card]')) return;

    // mini 播放器：按需为当前悬停 / 聚焦的条目建 tippy 实例，内容从该元素的 data-* 读取
    const owned = new WeakMap<HTMLElement, Instance>();
    let active: HTMLElement | null = null;

    const ensure = (el: HTMLElement): Instance | null => {
        const existing = owned.get(el);
        if (existing && !existing.state.isDestroyed) return existing;
        const [instance] = createTippy(el, {
            theme: 'auto',
            placement: 'top',
            maxWidth: 'min(19rem, 92vw)',
            interactive: false,
            appendTo: () => document.body,
            offset: [0, 8],
            trigger: 'manual',
            content: () => buildMiniPlayer(tipDataFromElement(el))
        });
        if (instance) owned.set(el, instance);
        return instance ?? null;
    };

    const hide = () => {
        if (!active) return;
        owned.get(active)?.hide();
        active = null;
    };

    const showFromEvent = (event: Event) => {
        const node = event.target;
        if (!(node instanceof Element)) return;
        const el = node.closest<HTMLElement>('[data-music-tip]');
        if (!el) return;
        if (active === el) return;
        hide();
        const inst = ensure(el);
        if (!inst) return;
        active = el;
        inst.show();
    };

    const onOut = (event: Event) => {
        if (!active) return;
        const related = (event as MouseEvent).relatedTarget;
        if (related instanceof Node && active.contains(related)) return;
        hide();
    };
    const onFocusOut = (event: FocusEvent) => {
        if (!active) return;
        const related = event.relatedTarget;
        if (related instanceof Node && active.contains(related)) return;
        hide();
    };

    document.addEventListener('mouseover', showFromEvent);
    document.addEventListener('mouseout', onOut);
    document.addEventListener('focusin', showFromEvent);
    document.addEventListener('focusout', onFocusOut);

    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-music-card]'));
    const onResize = () => {
        cards.forEach((card) => {
            const btn = card.querySelector<HTMLButtonElement>('[data-music-more]');
            if (btn && btn.getAttribute('aria-expanded') !== 'true') applyCollapse(card, false);
        });
    };
    window.addEventListener('resize', onResize);

    cards.forEach((card) => {
        if (card.dataset.musicBound === '1') return;
        card.dataset.musicBound = '1';
        const btn = card.querySelector<HTMLButtonElement>('[data-music-more]');
        const text = card.querySelector<HTMLElement>('[data-music-more-text]');
        if (btn) {
            const total = Number(btn.dataset.total) || 0;
            btn.addEventListener('click', () => {
                const expanded = btn.getAttribute('aria-expanded') === 'true';
                btn.setAttribute('aria-expanded', expanded ? 'false' : 'true');
                btn.classList.toggle('open', !expanded);
                if (text) {
                    text.textContent = expanded ? `展开其余 ${Math.max(0, total - COLLAPSED_COUNT)} 首（共 ${total} 首）` : '收起';
                }
                applyCollapse(card, true);
            });
        }
        applyCollapse(card, false);
    });

    if (document.fonts?.ready) document.fonts.ready.then(onResize);

    return () => {
        window.removeEventListener('resize', onResize);
        document.removeEventListener('mouseover', showFromEvent);
        document.removeEventListener('mouseout', onOut);
        document.removeEventListener('focusin', showFromEvent);
        document.removeEventListener('focusout', onFocusOut);
        hide();
    };
}
