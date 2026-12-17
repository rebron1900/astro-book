/**
 * 时间线「音乐」卡片交互：
 * - 3 列展示前 6 首；超出部分收进「还有 N 首」，悬停 / 聚焦 / 点击弹出可滚动完整清单；
 * - 小屏（≤30rem）卡片底部不放入口，悬停 / 聚焦 / 点按左侧封面弹出可滚动完整清单；
 * - 所有带 data-music-tip 的曲目行 / 封面悬停或聚焦时弹出 tippy mini 播放器（懒建实例）。
 *
 * 这里的 tippy 直接走 tippy.js 并自行按次销毁，不登记到 createTippy 的全局池：
 * 首页 / 归档等长列表页会在初始化时创建大量 tippy（阅读截断、Emby 等），
 * 全局池超过 80 个会回收最早的实例，曾把「还有 N 首」的常驻浮层提前销毁，
 * 导致音乐卡片的多余曲目清单只在 tippy 较少的音乐页能弹出。
 *
 * 悬停延迟沿用 createTippy 的全站默认值（DEFAULT_DELAY），不再自定更短的数值，
 * 保证和其它卡片（影视、阅读等）的浮层出现节奏一致。
 */
import tippy from 'tippy.js';
import type { Instance, Placement, Props } from 'tippy.js';
import { buildMiniPlayer, tipDataFromElement } from './music-player';
import { DEFAULT_DELAY } from './tippy';

export function initMusicCards(): (() => void) | void {
    if (!document.querySelector('[data-music-card]')) return;

    const instances = new Set<Instance>();

    const createCardTippy = (target: Element, options: Partial<Props>): Instance | null => {
        const result = tippy(target as unknown as Parameters<typeof tippy>[0], options as Parameters<typeof tippy>[1]);
        const created: Instance[] = Array.isArray(result) ? result : [result];
        created.forEach((instance) => instances.add(instance));
        return created[0] ?? null;
    };

    const narrowMq = window.matchMedia('(max-width: 30rem)');
    const isNarrow = () => narrowMq.matches;

    // mini 播放器：按需为当前悬停 / 聚焦的条目建 tippy 实例，内容从该元素的 data-* 读取
    const owned = new WeakMap<HTMLElement, Instance>();
    let active: HTMLElement | null = null;

    const ensure = (el: HTMLElement): Instance | null => {
        const existing = owned.get(el);
        if (existing && !existing.state.isDestroyed) return existing;
        const instance = createCardTippy(el, {
            theme: 'auto',
            placement: 'top',
            maxWidth: 'min(19rem, 92vw)',
            interactive: false,
            appendTo: () => document.body,
            offset: [0, 8],
            delay: DEFAULT_DELAY,
            trigger: 'manual',
            content: () => buildMiniPlayer(tipDataFromElement(el), { progress: false })
        });
        if (instance) owned.set(el, instance);
        return instance;
    };

    const hide = () => {
        if (!active) return;
        owned.get(active)?.hide();
        active = null;
    };

    // tippy 的 delay 只作用于它自己的 trigger，这里是 manual + 手动 show()，
    // 必须自己按全站默认延迟（260ms）再弹，否则鼠标一碰就出现，比其它卡片更跳。
    let showTimer: number | null = null;
    const cancelPendingShow = () => {
        if (showTimer !== null) {
            window.clearTimeout(showTimer);
            showTimer = null;
        }
    };

    const showFromEvent = (event: Event) => {
        const node = event.target;
        if (!(node instanceof Element)) return;
        const el = node.closest<HTMLElement>('[data-music-tip]');
        if (!el) return;
        // 小屏封面只负责弹出完整清单，不再弹 mini 播放器
        if (isNarrow() && el.closest('[data-music-stack]')) return;
        if (active === el) return;
        cancelPendingShow();
        hide();
        // 键盘聚焦不等悬停延迟，直接弹；鼠标悬停按全站默认延迟
        if (event.type === 'focusin') {
            const focusInst = ensure(el);
            if (!focusInst) return;
            active = el;
            focusInst.show();
            return;
        }
        showTimer = window.setTimeout(() => {
            showTimer = null;
            const inst = ensure(el);
            if (!inst) return;
            active = el;
            inst.show();
        }, DEFAULT_DELAY[0]);
    };

    const onOut = (event: Event) => {
        cancelPendingShow();
        if (!active) return;
        const related = (event as MouseEvent).relatedTarget;
        if (related instanceof Node && active.contains(related)) return;
        hide();
    };
    const onFocusOut = (event: FocusEvent) => {
        cancelPendingShow();
        if (!active) return;
        const related = event.relatedTarget;
        if (related instanceof Node && active.contains(related)) return;
        hide();
    };
    // 触屏没有 hover：点按条目显示 mini 播放器，点其他位置关闭
    const onClick = (event: MouseEvent) => {
        if (!window.matchMedia('(hover: none)').matches) return;
        const node = event.target;
        const candidate = node instanceof Element ? node.closest<HTMLElement>('[data-music-tip]') : null;
        const el = isNarrow() && candidate?.closest('[data-music-stack]') ? null : candidate;
        cancelPendingShow();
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

    // 完整清单：tippy 里放「今日歌单」，可滚动、可移入浮层，点击外部关闭
    const bindRest = (trigger: HTMLElement, template: HTMLTemplateElement, placement: Placement) =>
        createCardTippy(trigger, {
            theme: 'auto',
            placement,
            maxWidth: 'min(21rem, 92vw)',
            interactive: true,
            appendTo: () => document.body,
            offset: [0, 8],
            // 出现延迟与全站默认一致；保留 60ms 隐藏延迟，便于鼠标从触发区移入浮层继续滚动
            delay: [DEFAULT_DELAY[0], 60],
            trigger: 'mouseenter focus click',
            content: () => {
                const panel = document.createElement('div');
                panel.appendChild(template.content.cloneNode(true));
                return panel;
            }
        });

    // 桌面端挂在「还有 N 首」上；小屏（≤30rem）底部入口隐藏，改挂在左侧封面上
    const stackBindings: Array<{ mq: MediaQueryList; onChange: () => void }> = [];
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-music-card]'));
    cards.forEach((card) => {
        if (card.dataset.musicBound === '1') return;
        card.dataset.musicBound = '1';
        const trigger = card.querySelector<HTMLElement>('[data-music-rest]');
        const stack = card.querySelector<HTMLElement>('[data-music-stack]');
        const template = card.querySelector<HTMLTemplateElement>('[data-music-rest-template]');
        if (!template) return;
        if (trigger) bindRest(trigger, template, 'top-start');

        if (!stack) return;
        let stackInst: Instance | null = null;
        const syncStack = () => {
            if (narrowMq.matches) {
                if (stackInst && !stackInst.state.isDestroyed) return;
                stack.tabIndex = 0;
                stack.setAttribute('role', 'button');
                stack.setAttribute('aria-label', '查看今日歌单完整清单');
                stackInst = bindRest(stack, template, 'bottom-start');
            } else {
                stack.removeAttribute('tabindex');
                stack.removeAttribute('role');
                stack.removeAttribute('aria-label');
                if (stackInst) {
                    if (!stackInst.state.isDestroyed) stackInst.destroy();
                    instances.delete(stackInst);
                    stackInst = null;
                }
            }
        };
        syncStack();
        narrowMq.addEventListener('change', syncStack);
        stackBindings.push({ mq: narrowMq, onChange: syncStack });
    });

    return () => {
        stackBindings.forEach(({ mq, onChange }) => mq.removeEventListener('change', onChange));
        document.removeEventListener('mouseover', showFromEvent);
        document.removeEventListener('mouseout', onOut);
        document.removeEventListener('focusin', showFromEvent);
        document.removeEventListener('focusout', onFocusOut);
        document.removeEventListener('click', onClick);
        cancelPendingShow();
        hide();
        instances.forEach((instance) => {
            if (!instance.state.isDestroyed) instance.destroy();
        });
        instances.clear();
    };
}
