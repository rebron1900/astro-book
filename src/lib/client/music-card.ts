/**
 * 时间线「音乐」卡片交互：
 * - 3 列展示前 6 首；超出部分收进「还有 N 首」，悬停 / 聚焦 / 点击弹出可滚动完整清单；
 * - 所有带 data-music-tip 的曲目行 / 封面悬停或聚焦时弹出 tippy mini 播放器（懒建实例）。
 */
import type { Instance } from 'tippy.js';
import { createTippy } from './tippy';
import { buildMiniPlayer, tipDataFromElement } from './music-player';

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
            content: () => buildMiniPlayer(tipDataFromElement(el), { progress: false })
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
    // 触屏没有 hover：点按条目显示 mini 播放器，点其他位置关闭
    const onClick = (event: MouseEvent) => {
        if (!window.matchMedia('(hover: none)').matches) return;
        const node = event.target;
        const el = node instanceof Element ? node.closest<HTMLElement>('[data-music-tip]') : null;
        if (!el) {
            hide();
            return;
        }
        const inst = ensure(el);
        if (!inst) return;
        active = el;
        inst.show();
    };

    document.addEventListener('mouseover', showFromEvent);
    document.addEventListener('mouseout', onOut);
    document.addEventListener('focusin', showFromEvent);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('click', onClick);

    // 「还有 N 首」：tippy 里放完整清单，可滚动、可移入浮层，点击外部关闭
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-music-card]'));
    cards.forEach((card) => {
        if (card.dataset.musicBound === '1') return;
        card.dataset.musicBound = '1';
        const trigger = card.querySelector<HTMLElement>('[data-music-rest]');
        const template = card.querySelector<HTMLTemplateElement>('[data-music-rest-template]');
        if (!trigger || !template) return;
        createTippy(trigger, {
            theme: 'auto',
            placement: 'top-start',
            maxWidth: 'min(21rem, 92vw)',
            interactive: true,
            appendTo: () => document.body,
            offset: [0, 8],
            delay: [150, 60],
            trigger: 'mouseenter focus click',
            content: () => {
                const panel = document.createElement('div');
                panel.appendChild(template.content.cloneNode(true));
                return panel;
            }
        });
    });

    return () => {
        document.removeEventListener('mouseover', showFromEvent);
        document.removeEventListener('mouseout', onOut);
        document.removeEventListener('focusin', showFromEvent);
        document.removeEventListener('focusout', onFocusOut);
        document.removeEventListener('click', onClick);
        hide();
    };
}
