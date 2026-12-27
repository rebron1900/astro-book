import htmx from 'htmx.org';
import { createTippy } from './tippy';
import { initCards } from './cards-loader';
import initZoom from './zoom';
import limitHight from './fold';
import initGallery from './gallery';

let memosBound = false;

/**
 * /now 页的 memos 交互：htmx 无限加载 + 新内容重新初始化 zoom/折叠/tippy。
 * 仅在访问 /now 路由时由 Head.astro 按需动态导入，避免全站首屏加载 htmx.org。
 */
export default function initHtmxPages() {
    if (!location.pathname.includes('/now')) return;

    limitHight();
    htmx.process(document.body);

    if (memosBound) return;
    memosBound = true;

    // 绑在 document 而非 document.body，防止 ClientRouter 替换 body 后再次切回 /now 丢监听
    document.addEventListener('htmx:beforeSwap', () => {
        if (!location.pathname.includes('/now')) return;
        document.querySelector('.btn-more')?.remove();
    });

    document.addEventListener('htmx:afterSwap', () => {
        if (!location.pathname.includes('/now')) return;
        initZoom();
        initGallery();
        limitHight();
        void initCards();
        createTippy('.item-info', {
            allowHTML: true,
            interactive: true,
            maxWidth: 'none',
            theme: 'auto',
            appendTo: () => document.body
        });
    });
}
