/**
 * 滚动进入渐显（ScrollReveal）：
 * 从页面内的 `<script type="application/json" data-scroll-reveal>` 读取选择器，
 * 由 `onPageLoad(initScrollReveal)` 挂载并在导航离开时断开观察器与移除监听，
 * 避免旧版 `<script is:inline>` 每次 SPA 切页重复叠加 `astro:page-load` 监听与 observer。
 */
import { CONTENT_APPENDED_EVENT, prefersReducedMotion } from './dom';

export function initScrollReveal(): (() => void) | void {
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return;

    const selectors = Array.from(document.querySelectorAll<HTMLScriptElement>('script[data-scroll-reveal]'))
        .map((node) => {
            try {
                const parsed: unknown = JSON.parse(node.textContent || '""');
                return typeof parsed === 'string' ? parsed.trim() : '';
            } catch {
                return '';
            }
        })
        .filter(Boolean);

    if (!selectors.length) return;

    const timers = new Set<number>();
    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                const target = entry.target;
                target.classList.add('is-visible');
                observer.unobserve(target);
                // 显隐动画结束后撤掉 .scroll-reveal，避免覆盖卡片原有的 hover / active transition
                const timer = window.setTimeout(() => {
                    timers.delete(timer);
                    target.classList.remove('scroll-reveal', 'is-visible');
                }, 360);
                timers.add(timer);
            });
        },
        { rootMargin: '0px 0px -5% 0px', threshold: 0.04 }
    );

    const setup = (root: ParentNode = document) => {
        selectors.forEach((selector) => {
            root.querySelectorAll<HTMLElement>(selector).forEach((element) => {
                if (element.dataset.scrollRevealReady === 'true') return;
                element.dataset.scrollRevealReady = 'true';
                element.classList.add('scroll-reveal');
                observer.observe(element);
            });
        });
    };

    const onContentAppended = (event: Event) => {
        const root = (event as CustomEvent<{ root?: unknown }>).detail?.root;
        setup(root && typeof (root as ParentNode).querySelectorAll === 'function' ? (root as ParentNode) : document);
    };

    setup();
    document.addEventListener(CONTENT_APPENDED_EVENT, onContentAppended);

    return () => {
        document.removeEventListener(CONTENT_APPENDED_EVENT, onContentAppended);
        observer.disconnect();
        timers.forEach((timer) => window.clearTimeout(timer));
        timers.clear();
    };
}
