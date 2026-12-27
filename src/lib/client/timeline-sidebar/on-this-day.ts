import { shuffleArray } from './shared';

/** 往年今日列表：条目超过上限时，优先精确同日随机展示最多 N 条。 */
export function initOnThisDay(): void {
    document.querySelectorAll<HTMLUListElement>('ul[data-on-this-day]').forEach((list) => {
        const limit = Number(list.dataset.onThisDay) || 3;
        const items = Array.from(list.querySelectorAll<HTMLLIElement>(':scope > li'));
        if (items.length <= limit) {
            items.forEach((li) => (li.hidden = false));
            return;
        }
        const exact = items.filter((li) => li.dataset.exact === '1');
        const near = items.filter((li) => li.dataset.exact !== '1');
        const picked = new Set<HTMLLIElement>([...shuffleArray(exact), ...shuffleArray(near)].slice(0, limit));
        items.forEach((li) => {
            li.hidden = !picked.has(li);
        });
    });
}
