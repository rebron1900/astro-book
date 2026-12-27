/**
 * 时间线滚动渐入与无限翻页：
 * - 首屏以内可见行直接置 `is-visible`，避免拖慢 LCP；
 * - 翻页请求延迟预取（首屏后或空闲 4s），结果缓存在 pageCache 直接复用；
 * - 返回清理函数，在导航离开时释放观察器与全局事件监听。
 */

type RequestIdleCallbackFn = (cb: () => void, opts?: { timeout: number }) => number;

export function createRevealObserver(reduceMotion: boolean): IntersectionObserver | null {
    if (reduceMotion || !('IntersectionObserver' in window)) return null;
    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                entry.target.classList.add('is-visible');
                observer.unobserve(entry.target);
            });
        },
        { rootMargin: '0px 0px -5% 0px', threshold: 0.05 }
    );
    return observer;
}

export function setupReveal(
    root: Document | Element = document,
    revealObserver: IntersectionObserver | null = null,
    animate = true
): void {
    // 首屏里已经看得见的行不加动画：reveal-ready 会先把它设成 opacity .45 + translateY，
    // 等 IntersectionObserver 回调再补 520ms 过渡，LCP 就是被这 0.5–1s 拖到 6 秒的。
    // 只给首屏以下的行动画，观感一样（那些行本来就在视线外）。
    const viewportBottom = window.innerHeight;
    const rows = Array.from(
        root.querySelectorAll<HTMLElement>('.ledger-row:not([data-reveal-ready]), .timeline-month-row:not([data-reveal-ready])')
    );
    // 先把所有行的位置读出来（一次布局），再统一写 class。
    // 边写 class 边 getBoundingClientRect 会让每一行都强制重排一次。
    const tops = rows.map((row) => row.getBoundingClientRect().top);
    rows.forEach((row, index) => {
        row.dataset.revealReady = 'true';
        const inFirstScreen = animate && tops[index] < viewportBottom;
        if (!animate || !revealObserver || inFirstScreen) {
            row.classList.add('is-visible');
            return;
        }
        row.classList.add('reveal-ready');
        revealObserver.observe(row);
    });
}

export interface InfiniteScrollOptions {
    onNewRows: (animate?: boolean) => void;
}

export function initInfiniteScroll(list: HTMLElement, { onNewRows }: InfiniteScrollOptions): () => void {
    let loading = false;
    const pageCache = new Map<string, Promise<string | null>>();

    const fetchPage = (url: string): Promise<string | null> => {
        let pending = pageCache.get(url);
        if (!pending) {
            pending = fetch(url, { headers: { 'X-Requested-With': 'fetch' } })
                .then((response) => {
                    if (!response.ok) throw new Error('Request failed');
                    return response.text();
                })
                .catch(() => {
                    pageCache.delete(url);
                    return null;
                });
            pageCache.set(url, pending);
        }
        return pending;
    };

    // 预取只做一页，而且延到空闲：取到的 HTML 直接进 pageCache 复用，不提前解析。
    const prefetched = new Set<string>();
    const prefetchNext = () => {
        const url = list.dataset.next;
        if (!url || prefetched.has(url)) return;
        prefetched.add(url);
        void fetchPage(url).catch(() => undefined);
    };

    let prefetchScheduled = false;
    const schedulePrefetch = () => {
        if (prefetchScheduled) return;
        prefetchScheduled = true;
        const run = () => {
            if (!list.isConnected) return;
            prefetchNext();
        };
        const idle = (window as Window & { requestIdleCallback?: RequestIdleCallbackFn }).requestIdleCallback;
        if (typeof idle === 'function') idle(run, { timeout: 4000 });
        else window.setTimeout(run, 3000);
    };

    const loadNext = async (): Promise<boolean> => {
        if (loading) return false;
        const nextUrl = list.dataset.next;
        if (!nextUrl) return false;
        loading = true;
        try {
            const html = await fetchPage(nextUrl);
            if (!html) return false;
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const nextList = doc.querySelector<HTMLElement>('[data-timeline-list]');
            if (!nextList) return false;
            const incoming = Array.from(nextList.querySelectorAll<HTMLElement>('.ledger-row, .timeline-month-row'));
            if (!incoming.length) {
                list.dataset.next = '';
                return false;
            }
            if (list.dataset.groupBy === 'month') {
                incoming.forEach((row) => {
                    if (!row.matches('.timeline-month-row')) return;
                    const key = row.getAttribute('data-month-key');
                    const existing = key ? list.querySelector<HTMLElement>(`.timeline-month-row[data-month-key="${key}"]`) : null;
                    const grid = existing?.querySelector<HTMLElement>('.timeline-month-grid');
                    if (grid) {
                        row.querySelectorAll('.timeline-month-grid > *').forEach((card) => grid.append(card));
                    } else {
                        list.append(row);
                    }
                });
            } else {
                // 分页边界可能把同一天切成两段：首行与上一段末日相同时按「重复日期」处理，
                // 否则会再渲染一次日期标签（同一天出现两个 11.12 这种）。
                const lastKey = list.lastElementChild?.getAttribute('data-date-key') ?? null;
                incoming.forEach((row, idx) => {
                    if (idx === 0 && lastKey && row.getAttribute('data-date-key') === lastKey) {
                        row.classList.add('is-repeat');
                    }
                    list.append(row);
                });
            }
            const nextNext = nextList.getAttribute('data-next') || '';
            list.dataset.next = nextNext === nextUrl ? '' : nextNext;
            onNewRows();
            prefetchNext();
            return true;
        } catch {
            return false;
        } finally {
            loading = false;
        }
    };

    const sentinel = document.createElement('div');
    sentinel.className = 'timeline-sentinel';
    sentinel.setAttribute('aria-hidden', 'true');
    list.after(sentinel);

    const loadMoreButton = list.dataset.loadMore === 'true' ? document.createElement('button') : null;
    const loadStatus = document.querySelector<HTMLElement>('[data-timeline-load-status]');
    const refreshLoadStatus = () => {
        if (!loadStatus) return;
        loadStatus.textContent = list.dataset.next ? '继续往早年翻…' : '已经翻到最底一层了';
    };

    const PRELOAD_MARGIN_PX = 1200;
    let fillCheckRaf = 0;
    const isSentinelNearViewport = (): boolean => {
        if (!list.isConnected || !list.dataset.next || !sentinel.isConnected) return false;
        const rect = sentinel.getBoundingClientRect();
        // 隐藏容器下 rect 全 0，不触发加载
        if (rect.top === 0 && rect.bottom === 0 && rect.width === 0 && rect.height === 0) return false;
        return rect.top <= window.innerHeight + PRELOAD_MARGIN_PX;
    };
    const scheduleFillCheck = () => {
        if (fillCheckRaf || loading || !list.dataset.next) return;
        fillCheckRaf = requestAnimationFrame(() => {
            fillCheckRaf = 0;
            if (isSentinelNearViewport()) void requestNext();
        });
    };

    const requestNext = async (): Promise<boolean> => {
        if (loading || !list.dataset.next) return false;
        if (loadStatus) loadStatus.textContent = '正在翻下一页…';
        const loaded = await loadNext();
        refreshLoadStatus();
        if (loadMoreButton) loadMoreButton.hidden = !list.dataset.next;
        // 大屏上加载完一页后哨兵可能仍在视口/预加载区内，IO 不会二次回调且页面可能无滚动条，
        // 下一帧重测位置并在仍未填满时继续补载。
        if (loaded && list.dataset.next) scheduleFillCheck();
        return loaded;
    };

    onNewRows();
    refreshLoadStatus();
    // 用户先滚一下（说明真的在看）或者空闲 4 秒后，再预取下一页
    window.addEventListener('scroll', schedulePrefetch, { passive: true, once: true });
    schedulePrefetch();

    let scrollTicking = false;
    const onWindowScroll = () => {
        if (scrollTicking) return;
        scrollTicking = true;
        requestAnimationFrame(() => {
            scrollTicking = false;
            if (!list.isConnected) return;
            if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2600) void requestNext();
        });
    };
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    window.addEventListener('resize', scheduleFillCheck, { passive: true });

    const hidePagination = () => document.querySelector('.book-pagination')?.setAttribute('hidden', '');
    hidePagination();
    window.addEventListener('load', hidePagination);

    if (loadMoreButton) {
        loadMoreButton.type = 'button';
        loadMoreButton.className = 'timeline-load-more';
        loadMoreButton.textContent = '加载更多';
        loadMoreButton.hidden = !list.dataset.next;
        loadMoreButton.addEventListener('click', async () => {
            loadMoreButton.disabled = true;
            loadMoreButton.textContent = '加载中…';
            await requestNext();
            loadMoreButton.disabled = false;
            loadMoreButton.textContent = '加载更多';
            loadMoreButton.hidden = !list.dataset.next;
        });
        list.after(loadMoreButton);
    }

    let loadObserver: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
        loadObserver = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) void requestNext();
            },
            { rootMargin: `${PRELOAD_MARGIN_PX}px 0px` }
        );
        loadObserver.observe(sentinel);
    }

    let resizeObserver: ResizeObserver | null = null;
    if ('ResizeObserver' in window) {
        resizeObserver = new ResizeObserver(() => {
            scheduleFillCheck();
        });
        resizeObserver.observe(list);
    }

    // 首屏挂载后检查一次，确保大屏无滚动条时也能自动补满视口
    scheduleFillCheck();

    // 导航前清掉上一页残留的 window 监听 / observer，避免 detached 列表继续请求
    return () => {
        if (fillCheckRaf) {
            cancelAnimationFrame(fillCheckRaf);
            fillCheckRaf = 0;
        }
        window.removeEventListener('scroll', schedulePrefetch);
        window.removeEventListener('scroll', onWindowScroll);
        window.removeEventListener('resize', scheduleFillCheck);
        window.removeEventListener('load', hidePagination);
        loadObserver?.disconnect();
        resizeObserver?.disconnect();
    };
}
