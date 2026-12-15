/**
 * 灯箱信息栏：照片信息渲染、Artalk 评论懒加载、移动端抽屉手势。
 *
 * 评论状态收敛为判别联合 `CommentsState`；抽屉保留 48px 折叠高度与
 * 「向下拖 > 48px 收起」的手势阈值。
 */
import type { PhotoItem } from '../../photos/types';
import { icon } from './icons';
import { albumSlugOf, aspectLabel, dateLong, el } from './dom';
import { histogramSection } from './histogram';
import { cameraOf } from '../../photos/meta';
import { getCachedMyScore, getCachedRating, submitPhotoRating } from '../photo-ratings';

/* ------------------------------ 照片信息 ------------------------------ */

function sectionTitle(title: string, iconName: string): HTMLElement {
    const wrap = el('section', 'plb-section');
    const head = el('h3', 'plb-section-title');
    head.append(icon(iconName, 14), document.createTextNode(title));
    wrap.append(head);
    return wrap;
}

function kv(label: string, value: string): HTMLElement {
    const row = el('div', 'plb-kv');
    const key = el('span', 'plb-kv-key');
    key.textContent = label;
    const val = el('span', 'plb-kv-value');
    val.textContent = value;
    row.append(key, val);
    return row;
}

function snapHalfStar(num: number): number {
    return Math.min(5, Math.max(0, Math.round(num * 2) / 2));
}

function ratingSection(photoId: string): HTMLElement {
    const section = sectionTitle('访客评分', 'star');
    section.dataset.ratingPhoto = photoId;

    const row = el('div', 'plb-rate-row');
    const stars = el('div', 'plb-rate-stars');
    stars.setAttribute('role', 'group');
    stars.setAttribute('aria-label', '照片评分（支持半星）');
    const summaryEl = el('span', 'plb-rate-summary');

    const starBtns: Array<{ btn: HTMLButtonElement; fillEl: HTMLElement }> = [];
    let hoverScore = 0;

    const applyVisual = (activeScore: number, mine: number, popUntil = 0) => {
        const displayScore = hoverScore > 0 ? hoverScore : activeScore;
        stars.classList.toggle('is-rated', mine > 0);
        stars.classList.toggle('is-previewing', hoverScore > 0);
        starBtns.forEach(({ btn, fillEl }, idx) => {
            const rank = idx + 1;
            const ratio = Math.max(0, Math.min(1, displayScore - (rank - 1)));
            btn.classList.toggle('is-lit', ratio > 0);
            btn.classList.toggle('is-full', ratio >= 1);
            btn.classList.toggle('is-half', ratio > 0 && ratio < 1);
            fillEl.style.clipPath = `inset(0 ${Math.round((1 - ratio) * 100)}% 0 0)`;
            btn.setAttribute('aria-pressed', mine > 0 && Math.ceil(mine) === rank ? 'true' : 'false');
            btn.classList.remove('is-pop');
            if (popUntil > 0 && rank <= Math.ceil(popUntil)) {
                btn.style.setProperty('--star-delay', `${idx * 36}ms`);
                void btn.offsetWidth;
                btn.classList.add('is-pop');
            }
        });
    };

    const sync = (popUntil = 0) => {
        const rating = getCachedRating(photoId);
        const mine = getCachedMyScore(photoId);
        const snappedAvg = rating && rating.count > 0 ? snapHalfStar(rating.avg) : 0;
        const activeScore = mine > 0 ? mine : snappedAvg;
        stars.classList.toggle('is-has-rating', activeScore > 0);
        applyVisual(activeScore, mine, popUntil);
        if (rating && rating.count > 0) {
            const mineText = mine > 0 ? ` · 我评 ${mine}` : '';
            summaryEl.textContent = `${rating.avg.toFixed(1)}（${rating.count} 人）${mineText}`;
        } else {
            summaryEl.textContent = '暂无评分';
        }
    };

    const scoreAtPointer = (btn: HTMLButtonElement, rank: number, clientX: number): number => {
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || clientX <= 0) return rank;
        return clientX - rect.left < rect.width / 2 ? rank - 0.5 : rank;
    };

    for (let s = 1; s <= 5; s += 1) {
        const btn = el('button', 'plb-star-btn');
        btn.type = 'button';
        btn.setAttribute('aria-label', `评 ${s} 星`);
        const baseStar = el('span', 'plb-star-base');
        baseStar.append(icon('star', 17));
        const fillStar = el('span', 'plb-star-fill');
        fillStar.append(icon('star', 17));
        btn.append(baseStar, fillStar);

        const updateHover = (event: PointerEvent) => {
            hoverScore = scoreAtPointer(btn, s, event.clientX);
            const rating = getCachedRating(photoId);
            const mine = getCachedMyScore(photoId);
            const fallback = rating && rating.count > 0 ? snapHalfStar(rating.avg) : 0;
            applyVisual(mine > 0 ? mine : fallback, mine);
        };
        btn.addEventListener('pointerenter', updateHover);
        btn.addEventListener('pointermove', updateHover);
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            const chosen = event.detail === 0 ? s : scoreAtPointer(btn, s, event.clientX);
            hoverScore = 0;
            stars.classList.add('is-has-rating');
            applyVisual(chosen, chosen, chosen);
            void submitPhotoRating(photoId, chosen).then(() => {
                if (section.isConnected) sync();
            });
        });
        starBtns.push({ btn, fillEl: fillStar });
        stars.append(btn);
    }

    stars.addEventListener('pointerleave', () => {
        if (!hoverScore) return;
        hoverScore = 0;
        sync();
    });

    row.append(stars, summaryEl);
    section.append(row);
    sync();
    return section;
}

export interface InfoRenderOptions {
    body: HTMLElement;
    albumTitles: Record<string, string>;
    onAlbumSelect: ((slug: string) => void) | null;
    onTagSelect: ((tag: string) => void) | null;
}

export function renderInfo(photo: PhotoItem, { body, albumTitles, onAlbumSelect, onTagSelect }: InfoRenderOptions): void {
    body.replaceChildren();

    const headline = el('div', 'plb-headline');
    const title = el('h2', 'plb-title');
    title.textContent = photo.title || '未命名';
    headline.append(title);
    if (photo.caption) {
        const caption = el('p', 'plb-caption');
        caption.textContent = photo.caption;
        headline.append(caption);
    }
    body.append(headline);

    const px = (Number(photo.width) || 0) * (Number(photo.height) || 0);
    const basic = sectionTitle('基本信息', 'info');
    basic.append(kv('标题', photo.title || '未命名'));
    if (Number(photo.width) > 0 && Number(photo.height) > 0) {
        basic.append(kv('分辨率', `${photo.width} × ${photo.height}`));
    }
    if (px > 0) basic.append(kv('像素', `${(px / 1_000_000).toFixed(1)} MP`));
    if (photo.width && photo.height) basic.append(kv('比例', aspectLabel(photo)));
    if (dateLong(photo)) basic.append(kv('拍摄时间', dateLong(photo)));
    if (photo.city) basic.append(kv('城市', photo.city));
    body.append(basic);
    body.append(ratingSection(photo.id));

    const exif = photo.exif || {};
    const entries = (
        [
            ['focal', '焦距', exif.focalLength ? String(exif.focalLength) : ''],
            ['aperture', '光圈', exif.fNumber ? `f/${exif.fNumber}` : ''],
            ['shutter', '快门', exif.exposureTime ? String(exif.exposureTime) : ''],
            ['iso', 'ISO', exif.iso ? String(exif.iso) : '']
        ] as Array<[string, string, string]>
    ).filter((entry) => entry[2]);
    if (entries.length > 0) {
        const cards = sectionTitle('拍摄参数', 'focal');
        const grid = el('div', 'plb-exif-grid');
        for (const [iconName, label, value] of entries) {
            const card = el('div', 'plb-exif-card');
            const iconWrap = el('span', 'plb-exif-icon');
            iconWrap.append(icon(iconName, 16));
            const text = el('span', 'plb-exif-text');
            const name = el('span', 'plb-exif-label');
            name.textContent = label;
            const val = el('strong', 'plb-exif-value');
            val.textContent = value;
            text.append(name, val);
            card.append(iconWrap, text);
            grid.append(card);
        }
        cards.append(grid);
        body.append(cards);
    }

    const histogram = histogramSection(photo, sectionTitle('直方图', 'chart'));
    if (histogram) body.append(histogram);

    const camera = cameraOf(photo);
    const lens = photo.exif?.lens || '';
    if (camera || lens) {
        const device = sectionTitle('设备信息', 'camera');
        if (camera) device.append(kv('相机', camera));
        if (lens) device.append(kv('镜头', lens));
        body.append(device);
    }

    if (photo.dominantColor) {
        const palette = sectionTitle('主色调', 'palette');
        const swatch = el('div', 'plb-swatch');
        const chip = el('span', 'plb-swatch-chip');
        chip.style.backgroundColor = photo.dominantColor;
        const swatchText = el('span', 'plb-swatch-text');
        const hex = el('strong', 'plb-swatch-hex');
        hex.textContent = photo.dominantColor.toUpperCase();
        const hsl = el('span', 'plb-swatch-hsl');
        const pieces = Number.isFinite(photo.hue)
            ? [`H ${photo.hue}°`, `S ${Math.round((photo.sat || 0) * 100)}%`, `L ${Math.round((photo.light || 0) * 100)}%`]
            : [];
        hsl.textContent = pieces.join(' · ');
        swatchText.append(hex, hsl);
        swatch.append(chip, swatchText);
        palette.append(swatch);
        body.append(palette);
    }

    const tags = Array.isArray(photo.tags) ? photo.tags.filter((tag) => typeof tag === 'string' && tag.trim() !== '') : [];
    if (tags.length > 0) {
        const tagSection = sectionTitle('标签', 'info');
        const chips = el('div', 'plb-tag-chips');
        for (const tag of tags) {
            const chip = el('button', 'plb-tag-chip');
            chip.type = 'button';
            chip.textContent = tag;
            chip.title = `只看「${tag}」`;
            chip.addEventListener('click', (event) => {
                if (!onTagSelect) return;
                event.preventDefault();
                onTagSelect(tag);
            });
            chips.append(chip);
        }
        tagSection.append(chips);
        body.append(tagSection);
    }

    const slug = albumSlugOf(photo);
    if (slug) {
        const albums = sectionTitle('相册', 'album');
        const chips = el('div', 'plb-album-chips');
        const link = el('a', 'plb-album-chip');
        link.href = `/photos/?album=${encodeURIComponent(slug)}`;
        link.textContent = albumTitles[slug] || slug;
        link.addEventListener('click', (event) => {
            if (!onAlbumSelect) return;
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onAlbumSelect(slug);
        });
        chips.append(link);
        albums.append(chips);
        body.append(albums);
    }
}

/* ------------------------------ Artalk 评论 ------------------------------ */

export type CommentsState =
    | { phase: 'idle' }
    | { phase: 'loading'; key: string }
    | { phase: 'mounted'; key: string }
    | { phase: 'error'; key: string; message: string };

export interface CommentsOptions {
    getPane: () => HTMLElement | null;
    getContainer: () => HTMLElement | null;
    isOpen: () => boolean;
    /** 当前照片的评论 pageKey；照片已切走时与请求时的 key 不一致。 */
    currentKey: () => string;
}

export interface CommentsController {
    ensure: (key: string) => void;
    destroy: () => void;
    state: () => CommentsState;
}

export function createComments(options: CommentsOptions): CommentsController {
    let state: CommentsState = { phase: 'idle' };
    let thread: { destroy: () => void } | null = null;

    const hint = () => options.getPane()?.querySelector<HTMLElement>('.plb-comments-hint') ?? null;

    const destroy = () => {
        try {
            thread?.destroy?.();
        } catch {
            // 第三方实例已卸载时忽略
        }
        thread = null;
        state = { phase: 'idle' };
        options.getContainer()?.replaceChildren();
        const node = hint();
        if (node) node.hidden = false;
    };

    const ensure = async (key: string) => {
        if (!options.isOpen()) return;
        if (state.phase === 'mounted' && state.key === key) return;
        if (state.phase === 'loading' && state.key === key) return;
        destroy();
        state = { phase: 'loading', key };
        const node = hint();
        if (node) {
            node.hidden = false;
            node.textContent = '评论加载中…';
        }
        try {
            const { mountArtalkThread } = await import('../artalk-thread');
            const container = options.getContainer();
            if (!container || !options.isOpen() || options.currentKey() !== key) {
                state = { phase: 'idle' };
                return;
            }
            thread = mountArtalkThread(container, key, (message) => {
                if (options.currentKey() !== key) return;
                const target = hint();
                if (!target) return;
                target.hidden = false;
                target.textContent = `评论服务暂时不可用：${message}`;
                state = { phase: 'error', key, message };
            });
            state = { phase: 'mounted', key };
            const loaded = hint();
            if (loaded) loaded.hidden = true;
        } catch {
            state = { phase: 'error', key, message: 'load failed' };
            const target = hint();
            if (target) target.textContent = '评论加载失败，稍后再试。';
        }
    };

    return {
        ensure: (key) => {
            void ensure(key);
        },
        destroy,
        state: () => state
    };
}

/* ------------------------------ 移动端抽屉手势 ------------------------------ */

/** 顶部区域下拉 > 48px 直接收起卡片（点按 Tab 仍按点击处理）。 */
export function attachSheetDrag(trigger: HTMLElement, isOpenCard: () => boolean, collapse: () => void, signal: AbortSignal): void {
    const THRESHOLD = 48;
    let startY = 0;
    let dragging = false;

    trigger.addEventListener(
        'pointerdown',
        (event) => {
            if (!isOpenCard() || event.button !== 0) return;
            dragging = true;
            startY = event.clientY;
        },
        { signal }
    );
    window.addEventListener(
        'pointermove',
        (event) => {
            if (!dragging) return;
            if (event.clientY - startY > THRESHOLD) {
                dragging = false;
                collapse();
            }
        },
        { passive: true, signal }
    );
    window.addEventListener('pointerup', () => (dragging = false), { passive: true, signal });
    window.addEventListener('pointercancel', () => (dragging = false), { passive: true, signal });
}
