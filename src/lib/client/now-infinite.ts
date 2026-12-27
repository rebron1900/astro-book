/**
 * `/now/` 随记原生无限加载（替代原 htmx `hx-get` / `hx-trigger="revealed"` 方案，运行时不依赖 htmx.org）。
 *
 * - 服务端在 `.btn-more` 哨兵上输出 `data-next-url` 与可点击兜底的 `<a class="loader" href="...">`；
 * - 原生 `fetch` 拉取下一静态分页 HTML，`DOMParser` 解析 `#atk-memoslist` 的条目与下一页地址，
 *   直接插入当前列表哨兵之前（不嵌套重复 `#atk-memoslist`）；
 * - `IntersectionObserver` 接近视口自动加载，也支持点击加载；并发请求与迟到响应由锁与
 *   `AbortController` 共同拦截，SPA 离开页面时清理 observer / 请求 / tippy / 事件监听；
 * - 追加后重新初始化 zoom、图库比例、折叠按钮、按需卡片脚本、tippy，并广播
 *   `CONTENT_APPENDED_EVENT` 供 `scroll-reveal` 等补挂。
 */
import { createScopedTippyPool, type ScopedTippyPool } from './tippy';
import { initCards } from './cards-loader';
import initZoom from './zoom';
import limitHight from './fold';
import initGallery from './gallery';
import { CONTENT_APPENDED_EVENT } from './dom';

type ObserverLike = Pick<IntersectionObserver, 'observe' | 'unobserve' | 'disconnect'>;

export interface NowInfiniteOptions {
    doc?: Document;
    win?: Window;
    fetchImpl?: typeof fetch;
    parseHtml?: (html: string) => Document;
    observerFactory?: (callback: IntersectionObserverCallback) => ObserverLike | null;
    refreshContent?: (root: HTMLElement) => void;
}

export function isNowPath(pathname: string): boolean {
    return pathname === '/now' || pathname.startsWith('/now/');
}

/** 从哨兵容器读取下一页 URL（忽略空值与 javascript: 伪协议）。 */
export function readNextUrl(container: Element | null): string | null {
    if (!container) return null;
    const raw =
        container.getAttribute('data-next-url') ||
        container.querySelector('a.loader')?.getAttribute('href') ||
        '';
    const next = raw.trim();
    if (!next || next.startsWith('javascript:') || next.startsWith('#')) return null;
    return next;
}

/** 从分页 HTML 文档中提取要追加的随记条目（排除 `.btn-more` 哨兵）与再下一页地址。 */
export function extractNowPageData(root: ParentNode): { items: Element[]; nextUrl: string | null } {
    const fetchedList = root.querySelector('#atk-memoslist');
    if (!fetchedList) return { items: [], nextUrl: null };
    const items = Array.from(fetchedList.children).filter(
        (el) => !el.classList.contains('btn-more') && el.tagName.toLowerCase() !== 'script'
    );
    return { items, nextUrl: readNextUrl(fetchedList.querySelector('.btn-more')) };
}

function defaultRefreshContent(root: HTMLElement, pool: ScopedTippyPool): void {
    initZoom();
    initGallery();
    limitHight();
    void initCards();
    const targets = Array.from(root.querySelectorAll<HTMLElement>('.item-info')).filter(
        (el) => !(el as HTMLElement & { _tippy?: unknown })._tippy
    );
    if (targets.length) {
        pool.create(targets, {
            allowHTML: true,
            interactive: true,
            maxWidth: 'none',
            theme: 'auto',
            appendTo: () => document.body
        });
    }
    document.dispatchEvent(new CustomEvent(CONTENT_APPENDED_EVENT, { detail: { root } }));
}

export default function initNowInfinite(options: NowInfiniteOptions = {}): (() => void) | void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const doc = options.doc ?? document;
    const win = options.win ?? window;
    if (!isNowPath(win.location.pathname)) return;

    const list = doc.querySelector<HTMLElement>('#atk-memoslist');
    const sentinel = list?.querySelector<HTMLElement>('.btn-more') ?? null;
    if (!list || !sentinel) return;

    // 初次进入即补折叠按钮（对齐原 htmx-pages 初次挂载行为）
    limitHight();

    let nextUrl = readNextUrl(sentinel);
    if (!nextUrl) {
        sentinel.remove();
        return undefined;
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    const parseHtml = options.parseHtml ?? ((html: string) => new DOMParser().parseFromString(html, 'text/html'));
    const pool = createScopedTippyPool();
    const refreshContent = options.refreshContent ?? ((root: HTMLElement) => defaultRefreshContent(root, pool));

    let loading = false;
    let disposed = false;
    let controller: AbortController | null = null;
    let observer: ObserverLike | null = null;
    const link = sentinel.querySelector<HTMLAnchorElement>('a.loader');

    const loadNext = async (): Promise<boolean> => {
        if (disposed || loading || !nextUrl) return false;
        const targetUrl = nextUrl;
        loading = true;
        sentinel.classList.add('is-loading');
        controller = new AbortController();

        try {
            const res = await fetchImpl(targetUrl, {
                signal: controller.signal,
                headers: { Accept: 'text/html' }
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const html = await res.text();
            if (disposed) return false;

            const { items, nextUrl: followingUrl } = extractNowPageData(parseHtml(html));
            if (items.length === 0) {
                nextUrl = null;
                sentinel.remove();
                observer?.disconnect();
                return false;
            }

            for (const item of items) list.insertBefore(item, sentinel);
            nextUrl = followingUrl;
            if (nextUrl) {
                sentinel.setAttribute('data-next-url', nextUrl);
                link?.setAttribute('href', nextUrl);
                // 同步地址栏为最新已加载页（用 replaceState 保留 ClientRouter history.state，避免刷分页历史记录）
                win.history.replaceState(win.history.state, '', targetUrl);
                if (observer) {
                    observer.unobserve(sentinel);
                    observer.observe(sentinel);
                }
            } else {
                sentinel.remove();
                observer?.disconnect();
            }

            refreshContent(list);
            return true;
        } catch (err) {
            if (controller?.signal.aborted || disposed) return false;
            console.warn('[now] 随记分页加载失败，可点击重试', err instanceof Error ? err.message : String(err));
            return false;
        } finally {
            loading = false;
            sentinel.classList.remove('is-loading');
            controller = null;
        }
    };

    const onClick = (event: MouseEvent) => {
        event.preventDefault();
        void loadNext();
    };
    link?.addEventListener('click', onClick);

    if (options.observerFactory !== undefined) {
        observer = options.observerFactory(() => {
            void loadNext();
        });
    } else if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) void loadNext();
            },
            { rootMargin: '240px 0px' }
        );
    }
    observer?.observe(sentinel);

    return () => {
        disposed = true;
        controller?.abort();
        controller = null;
        observer?.disconnect();
        observer = null;
        link?.removeEventListener('click', onClick);
        sentinel.classList.remove('is-loading');
        pool.destroy();
    };
}
