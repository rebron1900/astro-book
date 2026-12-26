/**
 * 时间线「音乐」卡片交互：
 * - 底部「查看全部 N 首曲目明细」悬停 / 聚焦 / 点按，由 tippy 弹出可滚动完整曲目清单；
 * - 所有带 data-music-tip 的曲目行悬停、聚焦或触屏点按时弹出 tippy mini 播放器（懒建实例）；
 * - 直接调用 tippy.js 并自行收集实例，不登记到 createTippy 的 80 条全局回收池，
 *   避免首页 / 归档等长列表页创建大量 tippy 时把音乐卡的常驻浮层提前销毁；
 * - 悬停延迟沿用全站默认值 DEFAULT_DELAY；出现延迟 260ms，隐藏保留 60ms，
 *   便于鼠标从触发区移入浮层继续滚动；
 * - 用 MutationObserver 监听时间线列表，滚动到底部无限加载追加的新卡片也会自动绑定；
 * - 由 List.astro 通过 onPageLoad 挂载，兼容 astro:page-load 与 View Transitions。
 */
import tippy from 'tippy.js';
import type { Instance, Props } from 'tippy.js';
import { buildMiniPlayer, tipDataFromElement } from './music-player';
import { DEFAULT_DELAY } from './tippy';

const VIEWPORT_POPPER_OPTIONS = {
    modifiers: [
        { name: 'flip', options: { boundary: 'viewport', padding: 8 } },
        { name: 'preventOverflow', options: { boundary: 'viewport', padding: 8 } }
    ]
};

export function initMusicCards(): (() => void) | void {
    if (!document.querySelector('[data-music-card]') && !document.querySelector('[data-timeline-list]')) return;

    const instances = new Set<Instance>();

    const createCardTippy = (target: Element, options: Partial<Props>): Instance | null => {
        const result = tippy(target as unknown as Parameters<typeof tippy>[0], options as Parameters<typeof tippy>[1]);
        const created: Instance[] = Array.isArray(result) ? result : [result];
        created.forEach((instance) => instances.add(instance));
        return created[0] ?? null;
    };

    // mini 播放器：按需为当前悬停 / 聚焦 / 点按的曲目行建 tippy 实例，内容从 data-* 读取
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
            popperOptions: VIEWPORT_POPPER_OPTIONS,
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

    // 触屏没有 hover：点按曲目行显示 mini 播放器，点其他位置关闭
    const onClick = (event: MouseEvent) => {
        if (!window.matchMedia('(hover: none)').matches) return;
        const node = event.target;
        const el = node instanceof Element ? node.closest<HTMLElement>('[data-music-tip]') : null;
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
    const bindCard = (card: HTMLElement) => {
        if (card.dataset.musicBound === '1') return;
        const trigger = card.querySelector<HTMLElement>('[data-music-rest]');
        const template = card.querySelector<HTMLTemplateElement>('[data-music-rest-template]');
        if (!trigger || !template) return;
        card.dataset.musicBound = '1';
        createCardTippy(trigger, {
            theme: 'auto',
            placement: 'top-start',
            maxWidth: 'min(21rem, 92vw)',
            interactive: true,
            appendTo: () => document.body,
            offset: [0, 8],
            // 以视口为翻转 / 防溢出边界：小屏上触发点偏上时自动翻到下方，不超出屏幕
            popperOptions: VIEWPORT_POPPER_OPTIONS,
            // 出现延迟与全站默认一致；保留 60ms 隐藏延迟，便于鼠标从触发区移入浮层继续滚动
            delay: [DEFAULT_DELAY[0], 60],
            trigger: 'mouseenter focus click',
            content: () => {
                const panel = document.createElement('div');
                panel.append(template.content.cloneNode(true));
                return panel;
            }
        });
    };

    const bindWithin = (node: Element) => {
        if (node.matches('[data-music-card]')) bindCard(node as HTMLElement);
        node.querySelectorAll<HTMLElement>('[data-music-card]').forEach(bindCard);
    };

    bindWithin(document.documentElement);

    // 时间线滚动到底部会追加下一页卡片：观察列表内新增节点后补绑浮层。
    const list = document.querySelector<HTMLElement>('[data-timeline-list]') ?? document.body;
    const observer = new MutationObserver((records) => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node instanceof Element) bindWithin(node);
            }
        }
    });
    observer.observe(list, { childList: true, subtree: true });

    return () => {
        observer.disconnect();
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
