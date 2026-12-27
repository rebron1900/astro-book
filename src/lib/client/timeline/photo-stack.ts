/**
 * 随记卡片多图堆叠画廊与自适应媒体布局：
 * - 缺尺寸元信息的老图在 load 后按与构建期（src/lib/memo-media.ts）一致的规则重算布局；
 * - 横向溢出时由左右翻页按钮滚动，鼠标悬停时当前图回正放大、右侧图让位。
 */
import { computePhotoGalleryLayout } from '../../memo-media';

const GALLERY_LAYOUT_CLASSES = ['is-single', 'is-single-video', 'is-strip'] as const;

type ContentVisibilityEvent = Event & { skipped?: boolean };

function createExpandChip(title: string): HTMLSpanElement {
    const chip = document.createElement('span');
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
    chip.setAttribute('title', title);
    chip.setAttribute('aria-label', title);
    return chip;
}

export function setupPhotoStacks(root: Document | Element = document, reduceMotion = false, cleanups?: Array<() => void>): void {
    root.querySelectorAll<HTMLElement>('.memo-photo-stack').forEach((stack) => {
        if (stack.dataset.photosReady === 'true') return;
        stack.dataset.photosReady = 'true';
        const photos = Array.from(stack.querySelectorAll<HTMLElement>('.memo-photo'));
        if (!photos.length) return;
        const gallery = stack.closest<HTMLElement>('[data-photo-gallery]');
        const prevButton = gallery ? gallery.querySelector<HTMLButtonElement>('[data-photo-nav="prev"]') : null;
        const nextButton = gallery ? gallery.querySelector<HTMLButtonElement>('[data-photo-nav="next"]') : null;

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
        const photoStep = (): number => {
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

        const scrollGallery = (direction: number) => {
            stack.scrollBy({ left: direction * photoStep(), behavior: reduceMotion ? 'auto' : 'smooth' });
        };

        if (gallery && prevButton && nextButton) {
            gallery.dataset.galleryReady = 'true';
            prevButton.addEventListener('click', () => scrollGallery(-1));
            nextButton.addEventListener('click', () => scrollGallery(1));
            stack.addEventListener('scroll', syncGalleryNav, { passive: true });
            window.addEventListener('resize', syncGalleryNav);
            cleanups?.push(() => window.removeEventListener('resize', syncGalleryNav));
        }

        const isImgOnly = stack.dataset.imgOnly === 'true';

        // 缺尺寸元信息的老图在 load 后按与构建期一致的单图分桶/等高条带规则更新样式
        const syncGalleryLayout = () => {
            if (stack.dataset.layout === 'single-video') return;
            const entries = photos.map((photo) => {
                const image = photo.querySelector<HTMLImageElement>('img');
                const type: 'image' | 'video' =
                    photo.dataset.mediaType === 'video' || (!photo.dataset.mediaType && Boolean(photo.querySelector('video')))
                        ? 'video'
                        : 'image';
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

                let chip = photo.querySelector<HTMLElement>('[data-photo-chip]');
                if (itemLayout.chip) {
                    if (!chip) {
                        chip = createExpandChip(itemLayout.chip);
                        photo.appendChild(chip);
                    } else {
                        chip.setAttribute('title', itemLayout.chip);
                        chip.setAttribute('aria-label', itemLayout.chip);
                    }
                } else if (chip) {
                    chip.remove();
                }
            });
        };

        const setActive = (activeIndex: number) => {
            const isStrip = stack.dataset.layout === 'strip';
            photos.forEach((photo, index) => {
                photo.classList.toggle('is-right', isStrip && activeIndex >= 0 && index > activeIndex);
                photo.classList.toggle('is-active', isStrip && index === activeIndex);
            });
        };

        let hasUnsized = false;
        let hasImmediate = false;
        photos.forEach((photo, index) => {
            const image = photo.querySelector<HTMLImageElement>('img');
            const video = photo.querySelector<HTMLVideoElement>('video');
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
            if (!(event as ContentVisibilityEvent).skipped) syncGalleryNav();
        });
        if (document.fonts?.ready) void document.fonts.ready.then(syncGalleryNav).catch(() => {});
        window.addEventListener('load', syncGalleryNav, { once: true });
        cleanups?.push(() => window.removeEventListener('load', syncGalleryNav));
        requestAnimationFrame(() => requestAnimationFrame(syncGalleryNav));
        syncGalleryNav();
    });
}
