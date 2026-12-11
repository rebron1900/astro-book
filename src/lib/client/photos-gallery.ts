/**
 * /photos/ 与 /photos/[album]/ 的客户端增强：
 * - ThumbHash 解码成占位图；
 * - 缩略图加载完成后淡入；
 * - 相册 / 年份 / 相机筛选；
 * - 点击图片交给 lightbox（高清图走 data-photo-hd，EXIF 走 data-photo-meta）；
 * - `?p=<photoId>` 自动打开灯箱。
 *
 * 统一通过 onPageLoad 注册并返回 cleanup，兼容 ClientRouter。
 */
import { onPageLoad } from './mount';
import { openLightbox } from './lightbox';
import { thumbHashToDataURL } from 'thumbhash';

function decodeBase64(value: string): Uint8Array | null {
    try {
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
}

function initGallery(): (() => void) | void {
    const grid = document.querySelector<HTMLElement>('[data-photo-grid]');
    if (!grid) return;

    // 1) ThumbHash 占位
    grid.querySelectorAll<HTMLImageElement>('img.photo-ph[data-thumbhash]').forEach((img) => {
        const hash = img.getAttribute('data-thumbhash');
        if (!hash) return;
        const bytes = decodeBase64(hash);
        if (!bytes) return;
        try {
            img.src = thumbHashToDataURL(bytes);
        } catch {
            // 单个占位失败不影响真实图片
        }
    });

    // 2) 真实缩略图淡入
    const markLoaded = (img: HTMLImageElement) => {
        img.classList.add('is-loaded');
    };
    const images = Array.from(grid.querySelectorAll<HTMLImageElement>('img.photo-img'));
    for (const img of images) {
        if (img.complete && img.naturalWidth > 0) markLoaded(img);
        else img.addEventListener('load', () => markLoaded(img), { once: true });
    }

    // 3) 筛选
    const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-photo-filter]'));
    const cards = Array.from(grid.querySelectorAll<HTMLElement>('.photo-card'));
    const summary = document.querySelector<HTMLElement>('[data-photo-filter-summary]');
    let activeKind = 'all';
    let activeValue = '';

    const applyFilter = () => {
        let visible = 0;
        for (const card of cards) {
            const matched =
                activeKind === 'all' ||
                (card.dataset as Record<string, string | undefined>)[activeKind] === activeValue;
            card.hidden = !matched;
            if (matched) visible += 1;
        }
        if (summary) {
            const label = activeKind === 'all' ? '全部' : activeValue;
            summary.textContent = `${visible} / ${cards.length} 张照片 · ${label}`;
        }
    };

    const onChipClick = (event: Event) => {
        const button = event.currentTarget as HTMLButtonElement;
        activeKind = button.dataset.filterKind || 'all';
        activeValue = button.dataset.filterValue || '';
        for (const chip of chips) {
            const active = chip === button;
            chip.classList.toggle('is-active', active);
            chip.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        applyFilter();
    };
    for (const chip of chips) {
        chip.addEventListener('click', onChipClick);
        chip.setAttribute('aria-pressed', chip.classList.contains('is-active') ? 'true' : 'false');
    }

    // 4) 点击进灯箱
    const onClick = (event: Event) => {
        const img = event.currentTarget as HTMLImageElement;
        event.preventDefault();
        openLightbox(img, { groupSelector: '.photo-grid' });
    };
    for (const img of images) {
        img.addEventListener('click', onClick);
    }

    // 5) ?p=<photoId> 自动打开
    let autoTimer = 0;
    const photoId = new URLSearchParams(window.location.search).get('p');
    if (photoId) {
        autoTimer = window.setTimeout(() => {
            const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(photoId) : photoId.replace(/"/g, '\\"');
            const target = grid.querySelector<HTMLImageElement>(`[data-photo-id="${escaped}"] img.photo-img`);
            target?.click();
        }, 120);
    }

    return () => {
        window.clearTimeout(autoTimer);
        for (const chip of chips) chip.removeEventListener('click', onChipClick);
        for (const img of images) img.removeEventListener('click', onClick);
    };
}

onPageLoad(initGallery);
