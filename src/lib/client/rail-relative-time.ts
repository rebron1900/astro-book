/**
 * 时间线左栏 .rail-time 相对时间挂载器（仅作用于 List.astro 的 [data-timeline-list]）。
 * - HTML 构建期保留原 HH:mm / 全天 兜底，浏览器端挂载后替换为口语相对时间；
 * - 每分钟统一刷新一次（仅写入变化的文本），并监听无限滚动 timeline:updated 与页面回前台；
 * - 返回清理函数，配合 onPageLoad 在路由切换时释放定时器与事件监听。
 */
import { formatRailRelativeTime, parseRailDatetime } from '../rail-relative-time';

const SELECTOR = '[data-timeline-list] .rail-time';

export function updateRailRelativeTimes(root: ParentNode = document, now: number = Date.now()): void {
    root.querySelectorAll<HTMLTimeElement>(SELECTOR).forEach((el) => {
        const parsed = parseRailDatetime(el.getAttribute('datetime'));
        if (!parsed) return;
        const next = formatRailRelativeTime(parsed, now);
        if (next && el.textContent !== next) {
            el.textContent = next;
        }
    });
}

export function initRailRelativeTime(): () => void {
    updateRailRelativeTimes();

    const timer = window.setInterval(() => {
        updateRailRelativeTimes();
    }, 60_000);

    const refresh = () => updateRailRelativeTimes();
    const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') updateRailRelativeTimes();
    };

    window.addEventListener('timeline:updated', refresh);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
        window.clearInterval(timer);
        window.removeEventListener('timeline:updated', refresh);
        document.removeEventListener('visibilitychange', onVisibilityChange);
    };
}
