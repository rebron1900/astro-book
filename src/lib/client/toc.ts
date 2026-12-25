/**
 * 文章右侧栏初始化：
 * 1. 阅读进度：随页面滚动更新百分比与 1.5px 细进度条（仅文章页右栏的 `.toc-progress`）；
 * 2. 原有目录高亮：用 IntersectionObserver 监听标题进入视口，高亮对应目录链接及其祖先 <li>。
 * ClientRouter 换页时在 astro:before-swap 与下次 initToc 前清理监听，避免重复绑定。
 */
let activeObserver: IntersectionObserver | null = null;
let activeCleanup: (() => void) | null = null;
let swapBound = false;

function teardown() {
    activeObserver?.disconnect();
    activeObserver = null;
    activeCleanup?.();
    activeCleanup = null;
}

export default function initToc() {
    teardown();

    if (!swapBound && typeof document !== 'undefined') {
        document.addEventListener('astro:before-swap', teardown);
        swapBound = true;
    }

    const root = document.documentElement;
    const pctNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-toc-progress-pct]'));
    const fillNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-toc-progress-fill]'));
    const trackNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-toc-progress-track]'));
    const hasProgress = pctNodes.length > 0 || fillNodes.length > 0;

    let raf = 0;
    let listening = false;

    function updateProgress() {
        raf = 0;
        const scrollTop = window.scrollY || root.scrollTop || 0;
        const max = Math.max(1, root.scrollHeight - window.innerHeight);
        const pct = Math.min(100, Math.max(0, Math.round((scrollTop / max) * 100)));
        const label = `${pct}%`;
        pctNodes.forEach((el) => (el.textContent = label));
        fillNodes.forEach((el) => (el.style.width = label));
        trackNodes.forEach((el) => el.setAttribute('aria-valuenow', String(pct)));
    }

    function scheduleProgress() {
        if (raf) return;
        raf = requestAnimationFrame(updateProgress);
    }

    if (hasProgress) {
        window.addEventListener('scroll', scheduleProgress, { passive: true });
        window.addEventListener('resize', scheduleProgress);
        listening = true;
        updateProgress();
    }

    activeCleanup = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (!listening) return;
        listening = false;
        window.removeEventListener('scroll', scheduleProgress);
        window.removeEventListener('resize', scheduleProgress);
    };

    const offset = 80;
    // 桌面右栏 + 移动端抽屉里各有一份目录，两份都要跟着正文高亮
    const links = document.querySelectorAll<HTMLAnchorElement>('.book-toc-content a, .book-header aside a');
    if (!links.length) return;

    const byHeading = new Map<HTMLElement, HTMLAnchorElement[]>();
    links.forEach((a) => {
        const id = a.getAttribute('href')?.slice(1) ?? '';
        const el = id ? document.getElementById(id) : null;
        if (!el) return;
        const group = byHeading.get(el) ?? [];
        group.push(a);
        byHeading.set(el, group);
    });
    if (!byHeading.size) return;

    /* 一次性清空所有高亮 */
    function clearAllActive() {
        links.forEach((a) => {
            a.classList.remove('active');
            a.closest('li')?.classList.remove('active');
        });
    }

    const io = (activeObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach((en) => {
                const matched = byHeading.get(en.target as HTMLElement);
                if (!matched) return;

                if (en.isIntersecting) {
                    clearAllActive();
                    matched.forEach((link) => {
                        link.classList.add('active');
                        let li = link.closest('li');
                        while (li) {
                            li.classList.add('active');
                            li = li.parentElement?.closest('li') ?? null;
                        }
                    });
                }
            });
        },
        {
            rootMargin: `-${offset}px 0px -60% 0px`
        }
    ));

    byHeading.forEach((_links, el) => io.observe(el));
}
