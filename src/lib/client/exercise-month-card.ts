/**
 * 时间线「月度运动统计」卡片交互：
 * - 底部「查看全部 N 次运动明细」悬停 / 聚焦 / 点按，由 tippy 弹出可滚动完整清单；
 * - 直接调用 tippy.js 并自行收集实例，不登记到 createTippy 的 80 条全局回收池，
 *   避免首页 / 归档等长列表页创建大量 tippy 时把月度卡的常驻浮层提前销毁
 *   （与 music-card.ts 的处理一致）；
 * - 悬停延迟沿用全站默认值 DEFAULT_DELAY；出现延迟 260ms，隐藏保留 60ms，
 *   便于鼠标从触发区移入浮层继续滚动；
 * - 用 MutationObserver 监听时间线列表，滚动到底部无限加载追加的新卡片也会自动绑定；
 * - 由 List.astro 通过 onPageLoad 挂载，兼容 astro:page-load 与 View Transitions。
 */
import tippy from 'tippy.js';
import type { Instance, Props } from 'tippy.js';
import { DEFAULT_DELAY } from './tippy';

export function initExerciseMonthCards(): (() => void) | void {
    if (!document.querySelector('[data-exercise-month-card]')) return;

    const instances = new Set<Instance>();

    const createCardTippy = (target: Element, options: Partial<Props>): Instance | null => {
        const result = tippy(target as unknown as Parameters<typeof tippy>[0], options as Parameters<typeof tippy>[1]);
        const created: Instance[] = Array.isArray(result) ? result : [result];
        created.forEach((instance) => instances.add(instance));
        return created[0] ?? null;
    };

    const bindCard = (card: HTMLElement) => {
        if (card.dataset.emBound === '1') return;
        const trigger = card.querySelector<HTMLElement>('[data-em-rest]');
        const template = card.querySelector<HTMLTemplateElement>('[data-em-detail-template]');
        if (!trigger || !template) return;
        card.dataset.emBound = '1';
        createCardTippy(trigger, {
            theme: 'auto',
            placement: 'top-start',
            maxWidth: 'min(21rem, 92vw)',
            interactive: true,
            appendTo: () => document.body,
            offset: [0, 8],
            // 以视口为翻转 / 防溢出边界：小屏上触发点偏上时自动翻到下方，不超出屏幕
            popperOptions: {
                modifiers: [
                    { name: 'flip', options: { boundary: 'viewport', padding: 8 } },
                    { name: 'preventOverflow', options: { boundary: 'viewport', padding: 8 } }
                ]
            },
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
        if (node.matches('[data-exercise-month-card]')) bindCard(node as HTMLElement);
        node.querySelectorAll<HTMLElement>('[data-exercise-month-card]').forEach(bindCard);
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
        instances.forEach((instance) => {
            if (!instance.state.isDestroyed) instance.destroy();
        });
        instances.clear();
    };
}
