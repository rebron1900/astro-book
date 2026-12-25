/**
 * 文章右侧栏（TOC）初始化：
 * 1. 阅读进度：随页面滚动更新百分比与 1.5px 细进度条（仅文章页右栏有 `.toc-progress` 时）；
 * 2. 章节高亮：按标题与视口的相对位置高亮当前章节（桌面右栏 + 移动端抽屉两份一起跟随）。
 *
 * 目录链接仍按 `href="#id"` 映射到正文标题；`加入评论` 不是章节，不参与高亮。
 * 使用 scroll + rAF 合帧而非 IntersectionObserver，滚动向上/向下与点击跳转后状态都一致。
 * ClientRouter 换页时在 astro:before-swap 与下次 initToc 前清理监听，避免重复绑定。
 */

type Cleanup = () => void;

/** 标题顶部越过视口顶部这个距离即视为当前章节（取小一点，避免相邻短章节被提前高亮） */
const ACTIVE_OFFSET = 80;

let activeCleanup: Cleanup | null = null;
let swapBound = false;

function teardown() {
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

    // 桌面右栏 + 移动端抽屉里的目录链接；「加入评论」不是章节
    const links = Array.from(
        document.querySelectorAll<HTMLAnchorElement>('.book-toc-content a[href^="#"], .book-header aside a[href^="#"]')
    ).filter((a) => a.getAttribute('href') !== '#join-comments');

    const byHeading = new Map<HTMLElement, HTMLAnchorElement[]>();
    links.forEach((a) => {
        const id = a.getAttribute('href')?.slice(1) ?? '';
        const el = id ? document.getElementById(id) : null;
        if (!el) return;
        const group = byHeading.get(el) ?? [];
        group.push(a);
        byHeading.set(el, group);
    });
    if (!byHeading.size && !hasProgress) return;

    const headings = Array.from(byHeading.keys()).sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );

    // 所有会出现 active 的 li（含嵌套目录的祖先），用于每次清空
    const listItems = new Set<HTMLElement>();
    links.forEach((a) => {
        let li = a.closest('li');
        while (li) {
            listItems.add(li);
            li = li.parentElement?.closest('li') ?? null;
        }
    });

    let raf = 0;

    function update() {
        raf = 0;

        if (hasProgress) {
            const scrollTop = window.scrollY || root.scrollTop || 0;
            const max = Math.max(1, root.scrollHeight - window.innerHeight);
            const pct = Math.min(100, Math.max(0, Math.round((scrollTop / max) * 100)));
            const label = `${pct}%`;
            pctNodes.forEach((el) => (el.textContent = label));
            fillNodes.forEach((el) => (el.style.width = label));
            trackNodes.forEach((el) => el.setAttribute('aria-valuenow', String(pct)));
        }

        if (headings.length) {
            let activeIndex = 0;
            for (let i = 0; i < headings.length; i += 1) {
                if (headings[i].getBoundingClientRect().top <= ACTIVE_OFFSET) activeIndex = i;
            }
            const active = headings[activeIndex];

            listItems.forEach((li) => li.classList.remove('active'));
            links.forEach((a) => a.classList.remove('active'));

            byHeading.get(active)?.forEach((a) => {
                a.classList.add('active');
                const li = a.closest('li');
                if (!li) return;
                if (a.closest('.book-toc-rail')) {
                    // 新版文章右栏：只高亮当前这一条，父级目录不跟着变粗
                    li.classList.add('active');
                    return;
                }
                // 花园等旧右栏保持原有行为：祖先 li 一并标记
                let current: HTMLElement | null = li;
                while (current) {
                    current.classList.add('active');
                    current = current.parentElement?.closest('li') ?? null;
                }
            });
        }
    }

    function schedule() {
        if (raf) return;
        raf = requestAnimationFrame(update);
    }

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    update();

    activeCleanup = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        window.removeEventListener('scroll', schedule);
        window.removeEventListener('resize', schedule);
    };
}
