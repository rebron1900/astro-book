import { pad2 } from '../../utils/format';
import { prefersReducedMotion } from '../dom';
import { parseJsonScript } from './shared';

interface MemoPoolEntry {
    text: string;
    dateLabel: string;
}

function formatAgo(label: string): string {
    const [y, m, d] = label.split('.').map(Number);
    if (!y || !m || !d) return '';
    const diffDays = Math.floor((Date.now() - new Date(y, m - 1, d).getTime()) / 86400000);
    if (diffDays <= 0) return '今天';
    if (diffDays < 30) return `${diffDays} 天前`;
    if (diffDays < 365) return `${Math.floor(diffDays / 30)} 个月前`;
    const years = (diffDays / 365).toFixed(1).replace(/\.0$/, '');
    return `${years} 年前`;
}

/** 随记页「记忆虫洞」随机穿越卡片交互，返回定时器清理函数。 */
export function initMemoWormhole(signal: AbortSignal): () => void {
    const intervals = new Set<number>();
    const timeouts = new Set<number>();

    const trackTimeout = (fn: () => void, ms: number): number => {
        const id = window.setTimeout(() => {
            timeouts.delete(id);
            fn();
        }, ms);
        timeouts.add(id);
        return id;
    };

    document.querySelectorAll<HTMLElement>('[data-memo-random]').forEach((section) => {
        const cardEl = section.querySelector<HTMLElement>('[data-wormhole-card]');
        const dateEl = section.querySelector<HTMLElement>('[data-memo-date]');
        const agoEl = section.querySelector<HTMLElement>('[data-memo-ago]');
        const textEl = section.querySelector<HTMLElement>('[data-memo-text]');
        const btn = section.querySelector<HTMLButtonElement>('[data-memo-flip]');
        if (!cardEl || !dateEl || !textEl) return;

        const pool = parseJsonScript<MemoPoolEntry[]>(section, 'script[data-memo-pool]');
        if (!pool?.length) return;

        let current = Math.floor(Math.random() * pool.length);
        let warping = false;

        const render = (idx: number) => {
            const item = pool[idx];
            if (!item) return;
            dateEl.textContent = item.dateLabel;
            if (agoEl) agoEl.textContent = formatAgo(item.dateLabel);
            textEl.textContent = item.text;
        };
        render(current);

        const triggerWarp = () => {
            if (pool.length <= 1 || warping) return;
            warping = true;

            let next = Math.floor(Math.random() * (pool.length - 1));
            if (next >= current) next += 1;
            current = next;
            const target = pool[current];

            if (prefersReducedMotion()) {
                render(current);
                warping = false;
                return;
            }

            if (btn) {
                btn.classList.remove('is-spinning');
                void btn.offsetWidth;
                btn.classList.add('is-spinning');
            }

            cardEl.classList.remove('is-warping-in');
            cardEl.classList.add('is-warping-out');

            // 日期辉光管滚轮跳变
            let ticks = 0;
            const scrambleTimer = window.setInterval(() => {
                ticks += 1;
                const randYear = 2021 + Math.floor(Math.random() * 6);
                const randMonth = pad2(1 + Math.floor(Math.random() * 12));
                const randDay = pad2(1 + Math.floor(Math.random() * 28));
                dateEl.textContent = `${randYear}.${randMonth}.${randDay}`;
                if (ticks >= 5) {
                    window.clearInterval(scrambleTimer);
                    intervals.delete(scrambleTimer);
                }
            }, 38);
            intervals.add(scrambleTimer);

            trackTimeout(() => {
                window.clearInterval(scrambleTimer);
                intervals.delete(scrambleTimer);
                if (target) render(current);
                cardEl.classList.remove('is-warping-out');
                cardEl.classList.add('is-warping-in');
                trackTimeout(() => {
                    cardEl.classList.remove('is-warping-in');
                    warping = false;
                }, 340);
            }, 200);
        };

        if (pool.length > 1) {
            btn?.addEventListener(
                'click',
                (e) => {
                    e.stopPropagation();
                    triggerWarp();
                },
                { signal }
            );
            cardEl.addEventListener('click', triggerWarp, { signal });
            cardEl.addEventListener(
                'keydown',
                (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        triggerWarp();
                    }
                },
                { signal }
            );
        }
    });

    return () => {
        intervals.forEach((id) => window.clearInterval(id));
        intervals.clear();
        timeouts.forEach((id) => window.clearTimeout(id));
        timeouts.clear();
    };
}
