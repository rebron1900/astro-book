/**
 * 沉浸灯箱底部胶片条（Filmstrip）：缩略图渲染、选中态同步、居中滚动与滚轮/拖拽交互。
 */
import type { PhotoItem } from '../../photos/types';
import { aspectOf, el, thumbDataUrl } from './dom';

export function renderFilmTrack(
    track: HTMLElement,
    photos: PhotoItem[],
    onSelect: (index: number) => void
): void {
    track.replaceChildren();
    photos.forEach((photo, i) => {
        const button = el('button', 'plb-thumb');
        button.type = 'button';
        button.dataset.filmIndex = String(i);
        button.style.width = `${Math.round(64 * Math.min(Math.max(aspectOf(photo), 0.42), 2.4))}px`;
        button.setAttribute('aria-label', photo.title || `第 ${i + 1} 张`);
        if (photo.title) button.title = photo.title;
        const hash = thumbDataUrl(photo);
        if (hash) {
            const ph = el('span', 'plb-thumb-ph');
            ph.style.backgroundImage = `url("${hash}")`;
            button.append(ph);
        }
        const img = el('img');
        img.src = photo.thumbUrl || photo.originalUrl;
        img.alt = '';
        img.loading = 'lazy';
        img.draggable = false;
        button.append(img);
        button.addEventListener('click', () => onSelect(i));
        track.append(button);
    });
}

export function syncFilmActive(track: HTMLElement, activeIndex: number): void {
    track.querySelectorAll<HTMLElement>('[data-film-index]').forEach((node) => {
        const active = Number(node.dataset.filmIndex) === activeIndex;
        node.classList.toggle('is-active', active);
        node.setAttribute('aria-current', active ? 'true' : 'false');
    });
}

export function centerFilmThumb(track: HTMLElement, activeIndex: number): void {
    const thumb = track.querySelector<HTMLElement>(`[data-film-index="${activeIndex}"]`);
    if (!thumb) return;
    const left = thumb.offsetLeft - (track.clientWidth - thumb.offsetWidth) / 2;
    track.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
}

/**
 * 胶片条滚轮横滚 + 鼠标左键按住拖拽滚动（拖拽超过 4px 抑制随后 click 误切图）。
 * 全部监听挂到 signal，灯箱销毁时一次性解绑。
 */
export function attachFilmTrackGestures(track: HTMLElement, signal: AbortSignal): void {
    track.addEventListener(
        'wheel',
        (event) => {
            const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
            if (!delta) return;
            event.preventDefault();
            event.stopPropagation();
            track.scrollLeft += delta;
        },
        { passive: false, signal }
    );

    let dragging = false;
    let dragged = false;
    let startX = 0;
    let startScroll = 0;

    track.addEventListener(
        'pointerdown',
        (event) => {
            if (event.button !== 0 || event.pointerType !== 'mouse') return;
            dragging = true;
            dragged = false;
            startX = event.clientX;
            startScroll = track.scrollLeft;
        },
        { signal }
    );

    track.addEventListener(
        'pointermove',
        (event) => {
            if (!dragging) return;
            const dx = event.clientX - startX;
            if (!dragged && Math.abs(dx) > 4) {
                dragged = true;
                track.classList.add('is-dragging');
                track.setPointerCapture?.(event.pointerId);
            }
            if (dragged) {
                track.scrollLeft = startScroll - dx;
            }
        },
        { signal }
    );

    const endDrag = (event: PointerEvent) => {
        if (!dragging) return;
        dragging = false;
        track.classList.remove('is-dragging');
        if (track.hasPointerCapture?.(event.pointerId)) {
            track.releasePointerCapture(event.pointerId);
        }
    };
    track.addEventListener('pointerup', endDrag, { signal });
    track.addEventListener('pointercancel', endDrag, { signal });
    track.addEventListener(
        'click',
        (event) => {
            if (!dragged) return;
            event.preventDefault();
            event.stopPropagation();
            dragged = false;
        },
        { capture: true, signal }
    );
}
