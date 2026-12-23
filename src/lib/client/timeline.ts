// 时间线页交互：无限滚动 + memo 展开 + 自适应媒体画廊 + 滚动渐入。
// 由 List.astro 通过 onPageLoad(initTimeline) 挂载；这里沿用原有 DOM 结构，
// 类型层面先关闭检查，后续可逐步补类型。
// @ts-nocheck
import initZoom from './zoom';
import { computePhotoGalleryLayout } from '../memo-media';

    export function initTimeline(): (() => void) | void {
        let activeCleanup = null;
        const boot = () => {
        const list = document.querySelector('[data-timeline-list]');
        if (!list || list.dataset.autoLoadReady === 'true') return;
        activeCleanup?.();
        activeCleanup = null;
        list.dataset.autoLoadReady = 'true';
        if (list.dataset.autoLoad === 'false') return;

        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        let loading = false;

        const setupMemoText = (root = document) => {
            const items = Array.from(root.querySelectorAll('[data-memo-text]'))
                .filter((box) => box.dataset.memoReady !== 'true')
                .map((box) => {
                    box.dataset.memoReady = 'true';
                    const block = box.closest('.memo-block');
                    const button = block?.querySelector('[data-memo-more]');
                    if (!button) return null;
                    const bar = block?.querySelector('[data-memo-more-bar]') ?? null;
                    const label = button.querySelector('[data-memo-more-label]') ?? null;
                    const body = box.querySelector('.memo-content');
                    return { box, button, bar, label, body };
                })
                .filter(Boolean);

            const applyCollapsedUi = ({ box, button, bar, label }, overflow) => {
                box.classList.toggle('is-collapsed', overflow);
                button.hidden = !overflow;
                if (bar) bar.hidden = !overflow;
                button.setAttribute('aria-expanded', 'false');
                button.setAttribute('aria-label', '展开全文');
                button.setAttribute('title', '展开全文');
                if (label) label.textContent = '展开全文';
            };

            // 先把所有盒子的溢出状态量完（读），再统一写 class / aria（写）。
            // 逐块「量一个、改一个」会让下一块的 scrollHeight 强制重排一次，列表越长越慢。
            const overflows = items.map(({ box }) =>
                box.classList.contains('is-expanded') ? null : box.scrollHeight > box.clientHeight + 2
            );
            items.forEach((entry, index) => {
                const overflow = overflows[index];
                if (overflow === null) return;
                applyCollapsedUi(entry, overflow);
            });

            items.forEach((entry) => {
                const { box, button, bar, label, body } = entry;
                const sync = () => {
                    if (box.classList.contains('is-expanded')) return;
                    applyCollapsedUi(entry, box.scrollHeight > box.clientHeight + 2);
                };

                if ('ResizeObserver' in window) {
                    const observer = new ResizeObserver(() => sync());
                    observer.observe(box);
                    if (body) observer.observe(body);
                }
                const row = box.closest('.ledger-row');
                row?.addEventListener('contentvisibilityautostatechange', (event) => {
                    if (!event.skipped) sync();
                });
                if (document.fonts?.ready) document.fonts.ready.then(sync);
                window.addEventListener('load', sync);
                requestAnimationFrame(() => requestAnimationFrame(sync));

                button.addEventListener('click', () => {
                    const isExpanded = box.classList.contains('is-expanded');
                    if (isExpanded) {
                        box.classList.remove('is-expanded');
                        box.classList.add('is-collapsed');
                        button.setAttribute('aria-label', '展开全文');
                        button.setAttribute('title', '展开全文');
                        button.setAttribute('aria-expanded', 'false');
                        if (label) label.textContent = '展开全文';
                        button.hidden = false;
                        if (bar) bar.hidden = false;
                        window.setTimeout(sync, 300);
                    } else {
                        box.style.setProperty('--memo-expanded-height', `${box.scrollHeight}px`);
                        box.classList.add('is-expanded');
                        box.classList.remove('is-collapsed');
                        button.setAttribute('aria-label', '收起');
                        button.setAttribute('title', '收起');
                        button.setAttribute('aria-expanded', 'true');
                        if (label) label.textContent = '收起';
                        button.hidden = false;
                        if (bar) bar.hidden = false;
                    }
                });
            });
        };

        const GALLERY_LAYOUT_CLASSES = [
            'is-single',
            'is-single-video',
            'is-strip'
        ];

        const setupPhotoStacks = (root = document) => {
            root.querySelectorAll('.memo-photo-stack').forEach((stack) => {
                if (stack.dataset.photosReady === 'true') return;
                stack.dataset.photosReady = 'true';
                const photos = Array.from(stack.querySelectorAll('.memo-photo'));
                if (!photos.length) return;
                const gallery = stack.closest('[data-photo-gallery]');
                const prevButton = gallery ? gallery.querySelector('[data-photo-nav="prev"]') : null;
                const nextButton = gallery ? gallery.querySelector('[data-photo-nav="next"]') : null;

                // 照片横向溢出时用两侧按钮替代滚动条：滚到两端时对应的按钮收起
                const syncGalleryNav = () => {
                    if (!gallery || !prevButton || !nextButton) return;
                    const maxScroll = stack.scrollWidth - stack.clientWidth;
                    const scrollable = maxScroll > 1;
                    prevButton.hidden = !scrollable || stack.scrollLeft <= 1;
                    nextButton.hidden = !scrollable || stack.scrollLeft >= maxScroll - 1;
                };

                // 翻页步长：默认翻过一屏的 3/4；单张很宽的照片按它自己的宽度翻，
                // 保证一次点击至少能完整越过一张，窄容器里也不会原地打转。
                const photoStep = () => {
                    const page = stack.clientWidth * 0.75;
                    let step = page > 0 ? page : 120;
                    if (photos.length > 1) {
                        const delta = photos[1].getBoundingClientRect().left - photos[0].getBoundingClientRect().left;
                        if (Math.abs(delta) > 8) step = Math.max(step, Math.abs(delta));
                    } else {
                        const width = photos[0].getBoundingClientRect().width;
                        if (width > 0) step = Math.max(step, width);
                    }
                    return step;
                };

                const scrollGallery = (direction) => {
                    stack.scrollBy({ left: direction * photoStep(), behavior: reduceMotion ? 'auto' : 'smooth' });
                };

                if (gallery && prevButton && nextButton) {
                    gallery.dataset.galleryReady = 'true';
                    prevButton.addEventListener('click', () => scrollGallery(-1));
                    nextButton.addEventListener('click', () => scrollGallery(1));
                    stack.addEventListener('scroll', syncGalleryNav, { passive: true });
                    window.addEventListener('resize', syncGalleryNav);
                }

                const isImgOnly = stack.dataset.imgOnly === 'true';

                // 缺尺寸元信息的老图在 load 后按与构建期一致的单图分桶/等高条带规则更新样式
                const syncGalleryLayout = () => {
                    if (stack.dataset.layout === 'single-video') return;
                    const entries = photos.map((photo) => {
                        const image = photo.querySelector('img');
                        const type = photo.dataset.mediaType || (photo.querySelector('video') ? 'video' : 'image');
                        let width = Number(photo.dataset.naturalW) || 0;
                        let height = Number(photo.dataset.naturalH) || 0;
                        if ((!width || !height) && image && image.naturalWidth && image.naturalHeight) {
                            width = image.naturalWidth;
                            height = image.naturalHeight;
                            photo.dataset.naturalW = String(width);
                            photo.dataset.naturalH = String(height);
                        }
                        return {
                            type,
                            size: width > 0 && height > 0 ? { width, height } : null
                        };
                    });

                    const computed = computePhotoGalleryLayout(entries, isImgOnly);
                    GALLERY_LAYOUT_CLASSES.forEach((cls) => stack.classList.remove(cls));
                    stack.classList.add(`is-${computed.layout}`);
                    stack.dataset.layout = computed.layout;

                    photos.forEach((photo, index) => {
                        const itemLayout = computed.items[index];
                        if (!itemLayout) return;
                        photo.dataset.mediaBucket = itemLayout.bucket;
                        if (itemLayout.isSized) photo.dataset.sized = 'true';
                        photo.classList.toggle('is-top-aligned', itemLayout.objectPosition === 'top center');
                        if (itemLayout.style) photo.setAttribute('style', itemLayout.style);
                        else photo.removeAttribute('style');

                        let chip = photo.querySelector('[data-photo-chip]');
                        if (itemLayout.chip) {
                            if (!chip) {
                                chip = document.createElement('span');
                                chip.className = 'memo-photo-chip';
                                chip.setAttribute('data-photo-chip', '');
                                const svgNS = 'http://www.w3.org/2000/svg';
                                const svg = document.createElementNS(svgNS, 'svg');
                                svg.setAttribute('viewBox', '0 0 24 24');
                                svg.setAttribute('fill', 'none');
                                svg.setAttribute('stroke', 'currentColor');
                                svg.setAttribute('stroke-width', '2');
                                svg.setAttribute('stroke-linecap', 'round');
                                svg.setAttribute('stroke-linejoin', 'round');
                                svg.setAttribute('aria-hidden', 'true');
                                const p1 = document.createElementNS(svgNS, 'polyline');
                                p1.setAttribute('points', '15 3 21 3 21 9');
                                const p2 = document.createElementNS(svgNS, 'polyline');
                                p2.setAttribute('points', '9 21 3 21 3 15');
                                const l1 = document.createElementNS(svgNS, 'line');
                                l1.setAttribute('x1', '21');
                                l1.setAttribute('y1', '3');
                                l1.setAttribute('x2', '14');
                                l1.setAttribute('y2', '10');
                                const l2 = document.createElementNS(svgNS, 'line');
                                l2.setAttribute('x1', '3');
                                l2.setAttribute('y1', '21');
                                l2.setAttribute('x2', '10');
                                l2.setAttribute('y2', '14');
                                svg.append(p1, p2, l1, l2);
                                chip.appendChild(svg);
                                photo.appendChild(chip);
                            }
                            chip.setAttribute('title', itemLayout.chip);
                            chip.setAttribute('aria-label', itemLayout.chip);
                        } else if (chip) {
                            chip.remove();
                        }
                    });
                };

                const setActive = (activeIndex) => {
                    const isStrip = stack.dataset.layout === 'strip';
                    photos.forEach((photo, index) => {
                        photo.classList.toggle('is-right', isStrip && activeIndex >= 0 && index > activeIndex);
                        photo.classList.toggle('is-active', isStrip && index === activeIndex);
                    });
                };

                let hasUnsized = false;
                let hasImmediate = false;
                photos.forEach((photo, index) => {
                    const image = photo.querySelector('img');
                    const video = photo.querySelector('video');
                    if (image) {
                        const isUnsized = photo.dataset.sized !== 'true';
                        if (isUnsized) hasUnsized = true;
                        if (image.complete && image.naturalWidth && image.naturalHeight) {
                            if (isUnsized) hasImmediate = true;
                        } else {
                            image.addEventListener(
                                'load',
                                () => {
                                    // 宽度确定后溢出状态可能才成立，重新同步一次布局与翻页按钮
                                    if (isUnsized) syncGalleryLayout();
                                    syncGalleryNav();
                                },
                                { once: true }
                            );
                        }
                    }
                    if (video) {
                        // 视频拿到时长前宽度是 300px，元数据到齐后溢出状态会变，需要重新同步
                        if (video.readyState >= 1) window.setTimeout(syncGalleryNav, 0);
                        else video.addEventListener('loadedmetadata', syncGalleryNav, { once: true });
                    }
                    photo.addEventListener('pointerenter', () => setActive(index));
                });
                stack.addEventListener('pointerleave', () => setActive(-1));
                if (hasUnsized && hasImmediate) {
                    syncGalleryLayout();
                }
                // 字体、图片陆续就位时气泡宽度/溢出状态还会变，这几个时机各补一次同步
                const row = stack.closest('.ledger-row');
                row?.addEventListener('contentvisibilityautostatechange', (event) => {
                    if (!event.skipped) syncGalleryNav();
                });
                if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncGalleryNav).catch(() => {});
                window.addEventListener('load', syncGalleryNav, { once: true });
                requestAnimationFrame(() => requestAnimationFrame(syncGalleryNav));
                syncGalleryNav();
            });
        };

        const revealObserver = !reduceMotion && 'IntersectionObserver' in window
            ? new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) return;
                    entry.target.classList.add('is-visible');
                    revealObserver.unobserve(entry.target);
                });
            }, { rootMargin: '0px 0px -5% 0px', threshold: 0.05 })
            : null;

        const setupReveal = (root = document, animate = true) => {
            // 首屏里已经看得见的行不加动画：reveal-ready 会先把它设成 opacity .45 + translateY，
            // 等 IntersectionObserver 回调再补 520ms 过渡，LCP 就是被这 0.5–1s 拖到 6 秒的。
            // 只给首屏以下的行动画，观感一样（那些行本来就在视线外）。
            const viewportBottom = window.innerHeight;
            const rows = Array.from(root.querySelectorAll('.ledger-row:not([data-reveal-ready]), .timeline-month-row:not([data-reveal-ready])'));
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
        };

        const setupNewRows = (animate = true) => {
            setupMemoText();
            setupPhotoStacks();
            setupReveal(document, animate);
            window.dispatchEvent(new CustomEvent('timeline:updated'));
        };

        const pageCache = new Map();
        const fetchPage = (url) => {
            if (!pageCache.has(url)) {
                pageCache.set(
                    url,
                    fetch(url, { headers: { 'X-Requested-With': 'fetch' } })
                        .then((response) => {
                            if (!response.ok) throw new Error('Request failed');
                            return response.text();
                        })
                        .catch(() => {
                            pageCache.delete(url);
                            return null;
                        })
                );
            }
            return pageCache.get(url);
        };

        // 预取只做一页，而且延到空闲：以前首屏就顺着 data-next 连取 3 页（约 66 KB）
        // 并且每页都 DOMParser 整篇 HTML，只为读下一个地址——那是移动端 List.js 八百多毫秒的主因。
        // 现在改成"滚过之后/空闲时才预取下一页"，取到的 HTML 直接进 pageCache 复用，不解析。
        const prefetched = new Set();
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
            const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
            if (typeof idle === 'function') idle(run, { timeout: 4000 });
            else window.setTimeout(run, 3000);
        };

        const loadNext = async () => {
            if (loading) return false;
            const nextUrl = list.dataset.next;
            if (!nextUrl) return false;
            loading = true;
            try {
                const html = await fetchPage(nextUrl);
                if (!html) return false;
                const doc = new DOMParser().parseFromString(html, 'text/html');
                const nextList = doc.querySelector('[data-timeline-list]');
                if (!nextList) return false;
                const incoming = Array.from(nextList.querySelectorAll('.ledger-row, .timeline-month-row'));
                if (!incoming.length) {
                    list.dataset.next = '';
                    return false;
                }
                if (list.dataset.groupBy === 'month') {
                    incoming.forEach((row) => {
                        if (!row.matches('.timeline-month-row')) return;
                        const key = row.getAttribute('data-month-key');
                        const existing = key ? list.querySelector(`.timeline-month-row[data-month-key="${key}"]`) : null;
                        const grid = existing?.querySelector('.timeline-month-grid');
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
                setupNewRows();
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
        const loadStatus = document.querySelector('[data-timeline-load-status]');
        const refreshLoadStatus = () => {
            if (!loadStatus) return;
            loadStatus.textContent = list.dataset.next ? '继续往早年翻…' : '已经翻到最底一层了';
        };

        const PRELOAD_MARGIN_PX = 1200;
        let fillCheckRaf = 0;
        const isSentinelNearViewport = () => {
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

        const requestNext = async () => {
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

        setupNewRows();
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

        let loadObserver = null;
        if ('IntersectionObserver' in window) {
            loadObserver = new IntersectionObserver((entries) => {
                if (entries.some((entry) => entry.isIntersecting)) void requestNext();
            }, { rootMargin: `${PRELOAD_MARGIN_PX}px 0px` });
            loadObserver.observe(sentinel);
        }

        let resizeObserver = null;
        if ('ResizeObserver' in window) {
            resizeObserver = new ResizeObserver(() => {
                scheduleFillCheck();
            });
            resizeObserver.observe(list);
        }

        // 首屏挂载后检查一次，确保大屏无滚动条时也能自动补满视口
        scheduleFillCheck();

        // 导航前清掉上一页残留的 window 监听 / observer，避免 detached 列表继续请求
        activeCleanup = () => {
            if (fillCheckRaf) {
                cancelAnimationFrame(fillCheckRaf);
                fillCheckRaf = 0;
            }
            window.removeEventListener('scroll', onWindowScroll);
            window.removeEventListener('resize', scheduleFillCheck);
            window.removeEventListener('load', hidePagination);
            loadObserver?.disconnect();
            resizeObserver?.disconnect();
            activeCleanup = null;
        };
        };
        boot();
        const onTimelineUpdated = () => initZoom();
        window.addEventListener('timeline:updated', onTimelineUpdated);
        return () => {
            activeCleanup?.();
            window.removeEventListener('timeline:updated', onTimelineUpdated);
        };
}
