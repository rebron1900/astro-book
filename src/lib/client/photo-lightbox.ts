/**
 * 沉浸照片灯箱（Afilmory 源码级布局，实现为本仓库自研 DOM/CSS）。
 *
 * 结构对齐原版：
 * - 双缓冲全屏模糊氛围背景（ThumbHash），切图交叉溶解，绝不是死黑；
 * - 主图方向性位移 + 淡入，底部 64px（移动 48px）按真实宽高比的 Filmstrip，滚轮横滚、选中居中；
 * - 顶栏右侧只留圆形毛玻璃图标按钮（复制链接 / 看原图 / 展开信息栏 / 关闭），舞台左右 hover 出现圆形切图箭头；
 * - 右侧 320px 半透明毛玻璃信息栏：Segment「信息 / 评论」+ 折叠按钮；信息按原版分组；
 * - 评论 Tab 懒加载 Artalk，每张照片独立 pageKey，切图/关闭 destroy。
 *
 * 清理：resetPhotoLightbox() 由页面在 astro:before-swap 与 explorer 清理函数里调用。
 */
import { thumbHashToDataURL } from 'thumbhash';
import type { PhotoItem } from '../../api/stores/photos';
import { createTippy } from './tippy';

type Layer = { el: HTMLDivElement; img: HTMLImageElement };

type Controls = {
    close: () => void;
    setZoom: (value: number) => void;
    resetTransform: (animate?: boolean) => void;
};

type Parts = {
    root: HTMLDivElement;
    ambient: [HTMLImageElement, HTMLImageElement];
    layers: [Layer, Layer];
    frame: HTMLDivElement;
    stage: HTMLDivElement;
    count: HTMLElement;
    toast: HTMLElement;
    filmTrack: HTMLElement;
    panes: Record<'info' | 'comments', HTMLElement>;
    infoBody: HTMLElement;
    commentsEl: HTMLElement;
    copyBtn: HTMLButtonElement;
    openLink: HTMLAnchorElement;
    closeBtn: HTMLButtonElement;
    zoomLabel: HTMLElement;
    tabs: { info: HTMLButtonElement; comments: HTMLButtonElement };
    prevNav: HTMLButtonElement;
    nextNav: HTMLButtonElement;
    progress: HTMLDivElement;
    progressPct: HTMLSpanElement;
    progressBytes: HTMLSpanElement;
    progressTitle: HTMLSpanElement;
    wakeNav: () => void;
    stopNav: () => void;
    destroyTips: () => void;
};

let parts: Parts | null = null;
let controls: Controls | null = null;
let sheetDragCleanup: (() => void) | null = null;
let activeKeydown: ((event: KeyboardEvent) => void) | null = null;
let photos: PhotoItem[] = [];
let index = -1;
let layerIndex = 0;
let isOpen = false;
let scale = 1;
let tx = 0;
let ty = 0;
let naturalScale = 1;
let lastFocus: HTMLElement | null = null;
let loadToken = 0;
let originalTimer = 0;
let leaveTimer = 0;
let originalAbort: AbortController | null = null;
let kickOriginal: (() => void) | null = null;
let activeTab: 'info' | 'comments' = 'info';
let albumTitles: Record<string, string> = {};
let albumSelectHandler: ((slug: string) => void) | null = null;
let ambientBase = -1;
let ambientBusy = false;
let ambientPending: PhotoItem | null = null;
let ambientToken = 0;
const MIN_SCALE = 1;
const MAX_SCALE = 5;

let artalkThread: { destroy: () => void } | null = null;
let artalkKey = '';
let artalkLoading = false;
const thumbUrlCache = new Map<string, string>();
const originalBlobCache = new Map<string, string>();

function cacheOriginalUrl(id: string, url: string): void {
    if (originalBlobCache.has(id)) {
        originalBlobCache.delete(id);
    }
    originalBlobCache.set(id, url);
    if (originalBlobCache.size > 8) {
        const oldestKey = originalBlobCache.keys().next().value;
        if (oldestKey) {
            const oldestUrl = originalBlobCache.get(oldestKey);
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            originalBlobCache.delete(oldestKey);
        }
    }
}

function clearLayerImg(layer: Layer): void {
    layer.img.alt = '';
    layer.img.removeAttribute('src');
}

function setProgress(
    visible: boolean,
    percent: number | null = null,
    loadedBytes = 0,
    totalBytes = 0
): void {
    if (!parts) return;
    parts.progress.hidden = !visible;
    if (!visible) {
        parts.progressPct.hidden = true;
        parts.progressBytes.hidden = true;
        return;
    }
    parts.progressTitle.textContent = '加载中';
    if (percent === null) {
        parts.progressPct.hidden = true;
    } else {
        parts.progressPct.hidden = false;
        parts.progressPct.textContent = `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
    }
    if (totalBytes > 0) {
        parts.progressBytes.hidden = false;
        parts.progressBytes.textContent = `${(loadedBytes / 1024 / 1024).toFixed(1)}MB / ${(totalBytes / 1024 / 1024).toFixed(1)}MB`;
    } else {
        parts.progressBytes.hidden = true;
    }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS: Record<string, string[]> = {
    link: ['M9.5 14.5 14.5 9.5', 'M7.8 12.2l-1.6 1.6a3.2 3.2 0 0 0 4.5 4.5l2.4-2.4', 'M16.2 11.8l1.6-1.6a3.2 3.2 0 0 0-4.5-4.5l-2.4 2.4'],
    external: ['M13 5h6v6', 'M19 5l-8 8', 'M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4'],
    info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 11v5', 'M12 7.6h.01'],
    comment: ['M4 5h16v11H9l-5 4z', 'M8 9.5h8', 'M8 12.5h5'],
    panel: ['M4 5h16v14H4z', 'M15 5v14'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    left: ['M15 5l-7 7 7 7'],
    right: ['M9 5l7 7-7 7'],
    plus: ['M12 5v14', 'M5 12h14'],
    minus: ['M5 12h14'],
    focal: ['M4 8h3l2-3h6l2 3h3v10H4z', 'M12 16a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4'],
    aperture: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 3l4.5 7.8M21 12h-9M16.5 19.8L12 12M7.5 19.8L12 12M3 12h4.5M7.5 4.2L12 12'],
    shutter: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M12 12l4-4.5', 'M12 4v2'],
    iso: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M9 9h6v6H9z'],
    camera: ['M4 8h3l2-3h6l2 3h3v10H4z', 'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7'],
    lens: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9'],
    palette: ['M12 3a9 9 0 0 0 0 18h1.5a2 2 0 0 0 0-4H13a1.5 1.5 0 0 1 0-3h3a4 4 0 0 0 0-8h-1a9 9 0 0 0-3-3z', 'M7.5 9h.01M10 6.5h.01M14 6.5h.01'],
    album: ['M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z'],
    chart: ['M5 19V10', 'M12 19V5', 'M19 19v-6']
};

function icon(name: string, size = 18): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICONS[name] || []) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        svg.appendChild(path);
    }
    return svg;
}

function aspectOf(photo: PhotoItem): number {
    const ratio = (Number(photo.width) || 0) / (Number(photo.height) || 1);
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 1.5;
}

function aspectLabel(photo: PhotoItem): string {
    const ratio = aspectOf(photo);
    if (ratio > 1.7) return '16:9';
    if (ratio > 1.45) return '3:2';
    if (ratio > 1.2) return '4:3';
    if (ratio > 1.05) return '1:1';
    if (ratio > 0.85) return '4:5';
    if (ratio > 0.68) return '3:4';
    return '2:3';
}

function dateLong(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(photo.dateTaken || '');
    if (!match) return '';
    const time = match[4] && match[5] ? ` · ${match[4]}:${match[5]}` : '';
    return `${match[1]}.${match[2]}.${match[3]}${time}`;
}

function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make || '';
}

function thumbDataUrl(photo: PhotoItem): string {
    const hash = photo.thumbHash || '';
    if (!hash) return '';
    const cached = thumbUrlCache.get(hash);
    if (cached !== undefined) return cached;
    let url = '';
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        url = thumbHashToDataURL(bytes);
    } catch {
        url = '';
    }
    thumbUrlCache.set(hash, url);
    return url;
}

const albumSlugOf = (photo: PhotoItem): string => photo.albumSlugs?.[0] || '';
const commentKey = (photo: PhotoItem): string => `/photos/${albumSlugOf(photo)}/?p=${photo.id}`;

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

/** 当前照片的亮度直方图：直接读缩略图的像素，读不到就整段不显示。 */
function histogramSection(photo: PhotoItem): HTMLElement | null {
    const url = photo.thumbUrl || photo.originalUrl;
    if (!url) return null;
    const wrap = sectionTitle('直方图', 'chart');
    const canvas = el('canvas', 'plb-hist');
    canvas.width = 480;
    canvas.height = 120;
    wrap.append(canvas);
    void drawHistogram(canvas, photo, wrap);
    return wrap;
}

/** 读缩略图像素；跨域拿不到就退回 ThumbHash 微图。 */
async function histogramSource(photo: PhotoItem, url: string): Promise<HTMLImageElement | null> {
    const direct = await new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
    });
    if (direct) return direct;
    const hashUrl = thumbDataUrl(photo);
    if (!hashUrl) return null;
    const img = new Image();
    img.src = hashUrl;
    img.decoding = 'async';
    await img.decode().catch(() => {});
    return img.naturalWidth > 0 ? img : null;
}

const HIST_BINS = 128;

/** 复刻原项目 HistogramChart：RGB + 亮度四通道，screen 混合叠画。 */
async function drawHistogram(canvas: HTMLCanvasElement, photo: PhotoItem, section: HTMLElement): Promise<void> {
    try {
        const url = photo.thumbUrl || photo.originalUrl;
        const source = await histogramSource(photo, url);
        if (!source) throw new Error('no source');
        const maxSize = 300;
        const ratio = Math.min(1, maxSize / source.naturalWidth, maxSize / source.naturalHeight);
        const width = Math.max(1, Math.floor(source.naturalWidth * ratio));
        const height = Math.max(1, Math.floor(source.naturalHeight * ratio));
        const sample = document.createElement('canvas');
        sample.width = width;
        sample.height = height;
        const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
        if (!sampleCtx) throw new Error('no ctx');
        sampleCtx.drawImage(source, 0, 0, width, height);
        const pixels = sampleCtx.getImageData(0, 0, width, height).data;

        const bins = {
            red: new Array<number>(HIST_BINS).fill(0),
            green: new Array<number>(HIST_BINS).fill(0),
            blue: new Array<number>(HIST_BINS).fill(0),
            luminance: new Array<number>(HIST_BINS).fill(0)
        };
        for (let i = 0; i < pixels.length; i += 4) {
            const r = pixels[i];
            const g = pixels[i + 1];
            const b = pixels[i + 2];
            bins.red[r >> 1] += 1;
            bins.green[g >> 1] += 1;
            bins.blue[b >> 1] += 1;
            const luma = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
            bins.luminance[luma >> 1] += 1;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        const W = canvas.width;
        const H = canvas.height;
        const channels: Array<[keyof typeof bins, string, number]> = [
            ['luminance', '255, 255, 255', 0.3],
            ['red', '255, 105, 97', 0.7],
            ['green', '52, 199, 89', 0.7],
            ['blue', '64, 156, 255', 0.7]
        ];
        const peak = Math.max(...bins.luminance, ...bins.red, ...bins.green, ...bins.blue);
        const barWidth = W / HIST_BINS;
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(28, 28, 30, 0.95)';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.lineWidth = 1;
        for (let i = 1; i <= 3; i += 1) {
            const y = Math.round((H / 4) * i) + 0.5;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(W, y);
            ctx.stroke();
        }
        if (peak > 0) {
            ctx.globalCompositeOperation = 'source-over';
            for (const [index, [channel, rgb, alpha]] of channels.entries()) {
                if (index > 0) ctx.globalCompositeOperation = 'screen';
                const gradient = ctx.createLinearGradient(0, 0, 0, H);
                gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`);
                gradient.addColorStop(1, `rgba(${rgb}, ${alpha * 0.1})`);
                ctx.fillStyle = gradient;
                for (let i = 0; i < bins[channel].length; i += 1) {
                    const value = bins[channel][i];
                    if (value <= 0) continue;
                    const barHeight = (value / peak) * H;
                    ctx.fillRect(i * barWidth, H - barHeight, barWidth * 0.8, barHeight);
                }
            }
            ctx.globalCompositeOperation = 'source-over';
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
        canvas.classList.add('is-ready');
    } catch {
        section.remove();
    }
}

function renderInfo(photo: PhotoItem): void {
    if (!parts) return;
    const body = parts.infoBody;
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

    const exif = photo.exif || {};
    const entries: Array<[string, string, string]> = [
        ['focal', '焦距', exif.focalLength ? String(exif.focalLength) : ''],
        ['aperture', '光圈', exif.fNumber ? `f/${exif.fNumber}` : ''],
        ['shutter', '快门', exif.exposureTime ? String(exif.exposureTime) : ''],
        ['iso', 'ISO', exif.iso ? String(exif.iso) : '']
    ].filter((entry) => entry[2]) as Array<[string, string, string]>;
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

    const histogram = histogramSection(photo);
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

    const slug = albumSlugOf(photo);
    if (slug) {
        const albums = sectionTitle('相册', 'album');
        const chips = el('div', 'plb-album-chips');
        const link = el('a', 'plb-album-chip');
        link.href = `/photos/?album=${encodeURIComponent(slug)}`;
        link.textContent = albumTitles[slug] || slug;
        link.addEventListener('click', (event) => {
            if (!albumSelectHandler) return;
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            albumSelectHandler(slug);
        });
        chips.append(link);
        albums.append(chips);
        body.append(albums);
    }
}

function renderFilm(): void {
    if (!parts) return;
    parts.filmTrack.replaceChildren();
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
        button.addEventListener('click', () => {
            if (i === index) return;
            setPhoto(i, i > index ? 1 : -1, true);
        });
        parts?.filmTrack.append(button);
    });
}

function syncFilmActive(): void {
    if (!parts) return;
    parts.filmTrack.querySelectorAll<HTMLElement>('[data-film-index]').forEach((node) => {
        const active = Number(node.dataset.filmIndex) === index;
        node.classList.toggle('is-active', active);
        node.setAttribute('aria-current', active ? 'true' : 'false');
    });
}

function centerFilm(): void {
    if (!parts) return;
    const track = parts.filmTrack;
    const thumb = track.querySelector<HTMLElement>(`[data-film-index="${index}"]`);
    if (!thumb) return;
    const left = thumb.offsetLeft - (track.clientWidth - thumb.offsetWidth) / 2;
    track.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
}

/**
 * 氛围背景：旧图始终保持不透明垫底，新图在更上层从 0 淡入。
 * 旧实现让两层同时交叉淡化，中途各约 0.5 透明度会漏出黑底，移动端看起来就是闪一下。
 * 过渡进行中再次切图只记下最后一张，等本次淡入结束后再补，避免回退到半透明中间态。
 */
function setAmbient(photo: PhotoItem, instant = false): void {
    if (!parts) return;
    if (ambientBusy && !instant) {
        ambientPending = photo;
        return;
    }

    const baseIndex = ambientBase;
    const base = baseIndex >= 0 ? parts.ambient[baseIndex] : null;
    const incoming = parts.ambient[baseIndex === 0 ? 1 : 0];
    const hash = thumbDataUrl(photo);

    incoming.hidden = false;
    incoming.classList.remove('is-current', 'is-visible');
    // 先把这一层压回透明且不参与过渡，避免留下上一轮的残影
    incoming.style.transition = 'none';
    incoming.style.opacity = '0';
    incoming.style.backgroundColor = photo.dominantColor || '#101216';
    const source = hash || photo.thumbUrl || '';
    if (source) {
        incoming.src = source;
    } else {
        incoming.removeAttribute('src');
    }
    void incoming.offsetWidth;
    incoming.style.transition = '';
    incoming.style.opacity = '';

    const settle = () => {
        ambientBusy = false;
        const pending = ambientPending;
        ambientPending = null;
        if (pending) setAmbient(pending);
    };

    const promote = () => {
        if (!parts) return;
        // 收起底图前把新层补到完全不透明，过渡尾部的 1%–3% 不会在收层瞬间跳一下
        incoming.style.transition = 'none';
        incoming.style.opacity = '1';
        void incoming.offsetWidth;
        incoming.style.transition = '';
        incoming.style.opacity = '';
        incoming.classList.add('is-current');
        incoming.classList.remove('is-visible');
        if (base) {
            base.classList.remove('is-current');
            base.hidden = true;
            base.removeAttribute('src');
        }
        ambientBase = parts.ambient.indexOf(incoming);
        settle();
    };

    if (instant) {
        promote();
        return;
    }

    if (!source) {
        // 没有可用图源时仅保留底色，旧图继续垫底，不空播一层
        settle();
        return;
    }

    ambientBusy = true;
    const token = ++ambientToken;
    const start = () => {
        if (!parts || token !== ambientToken) return;
        incoming.classList.add('is-visible');
        window.setTimeout(() => {
            if (!parts || token !== ambientToken) return;
            promote();
        }, 440);
    };

    const decoded = incoming.decode?.();
    if (!decoded) {
        start();
        return;
    }
    decoded.then(start).catch(() => {
        if (!parts || token !== ambientToken) return;
        // 缩略图地址解码失败时退回 ThumbHash 微图；再失败保留旧背景，不卡住后续切图
        const fallback = photo.thumbUrl && incoming.src !== photo.thumbUrl ? photo.thumbUrl : '';
        if (!fallback) {
            settle();
            return;
        }
        incoming.src = fallback;
        const retry = incoming.decode?.();
        if (retry) retry.then(start).catch(() => settle());
        else start();
    });
}

function build(): Parts {
    document.querySelectorAll('.plb').forEach((node) => node.remove());

    const root = el('div', 'plb');
    root.hidden = true;
    root.tabIndex = -1;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '照片查看');

    const ambientWrap = el('div', 'plb-ambient');
    ambientWrap.setAttribute('aria-hidden', 'true');
    const ambientA = el('img', 'plb-ambient-layer');
    const ambientB = el('img', 'plb-ambient-layer');
    for (const layer of [ambientA, ambientB]) {
        layer.alt = '';
        layer.decoding = 'async';
        layer.draggable = false;
    }
    ambientWrap.append(ambientA, ambientB);

    const veil = el('div', 'plb-veil');

    const count = el('span', 'plb-counter');
    const topActions = el('div', 'plb-actions');
    const stageTop = el('div', 'plb-stage-top');

    const copyBtn = el('button', 'plb-glass');
    copyBtn.type = 'button';
    copyBtn.title = '复制链接';
    copyBtn.setAttribute('aria-label', '复制链接');
    const copyLabel = el('span', 'plb-tab-label');
    copyLabel.textContent = '分享';
    copyBtn.append(icon('link'), copyLabel);

    const openLink = el('a', 'plb-glass');
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.title = '新标签打开原图';
    openLink.setAttribute('aria-label', '新标签打开原图');
    const openLabel = el('span', 'plb-tab-label');
    openLabel.textContent = '原图';
    openLink.append(icon('external'), openLabel);

    const closeBtn = el('button', 'plb-glass is-close');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    const closeLabel = el('span', 'plb-tab-label');
    closeLabel.textContent = '关闭';
    closeBtn.append(icon('close'), closeLabel);

    stageTop.append(count, topActions);

    const body = el('div', 'plb-body');
    const stage = el('div', 'plb-stage');
    const frame = el('div', 'plb-frame');

    const makeLayer = (): Layer => {
        const layer = el('div', 'plb-slide');
        const img = el('img', 'plb-img');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        layer.append(img);
        return { el: layer, img };
    };
    const layerA = makeLayer();
    const layerB = makeLayer();
    frame.append(layerA.el, layerB.el);

    const prev = el('button', 'plb-nav is-prev');
    prev.type = 'button';
    prev.setAttribute('aria-label', '上一张');
    prev.append(icon('left', 22));
    const next = el('button', 'plb-nav is-next');
    next.type = 'button';
    next.setAttribute('aria-label', '下一张');
    next.append(icon('right', 22));

    const zoomPill = el('div', 'plb-zoom-pill');
    const zoomOut = el('button', 'plb-zoom-btn');
    zoomOut.type = 'button';
    zoomOut.setAttribute('aria-label', '缩小');
    zoomOut.append(icon('minus', 15));
    const zoomLabel = el('span', 'plb-zoom-label');
    zoomLabel.textContent = '100%';
    const zoomIn = el('button', 'plb-zoom-btn');
    zoomIn.type = 'button';
    zoomIn.setAttribute('aria-label', '放大');
    zoomIn.append(icon('plus', 15));
    const oneBtn = el('button', 'plb-zoom-btn is-text');
    oneBtn.type = 'button';
    oneBtn.textContent = '1:1';
    zoomPill.append(zoomOut, zoomLabel, zoomIn, oneBtn);

    const progress = el('div', 'plb-progress');
    progress.hidden = true;
    progress.setAttribute('role', 'status');
    progress.setAttribute('aria-live', 'polite');
    const spinner = document.createElementNS(SVG_NS, 'svg');
    spinner.setAttribute('viewBox', '0 0 24 24');
    spinner.setAttribute('width', '18');
    spinner.setAttribute('height', '18');
    spinner.setAttribute('fill', 'none');
    spinner.setAttribute('stroke', 'currentColor');
    spinner.setAttribute('stroke-width', '2');
    spinner.setAttribute('stroke-linecap', 'round');
    spinner.setAttribute('aria-hidden', 'true');
    spinner.classList.add('plb-progress-spin');
    const arc = document.createElementNS(SVG_NS, 'path');
    arc.setAttribute('d', 'M12 3a9 9 0 1 0 9 9');
    spinner.append(arc);
    const progressBody = el('div', 'plb-progress-body');
    const progressRow = el('div', 'plb-progress-row');
    const progressTitle = el('span', 'plb-progress-title');
    progressTitle.textContent = '加载中';
    const progressPct = el('span', 'plb-progress-pct');
    progressPct.hidden = true;
    progressRow.append(progressTitle, progressPct);
    const progressBytes = el('span', 'plb-progress-bytes');
    progressBytes.hidden = true;
    progressBody.append(progressRow, progressBytes);
    progress.append(spinner, progressBody);

    const lightboxTips: Array<ReturnType<typeof createTippy>[number]> = [];
    const addLightboxTip = (target: Element, content: string, placement: 'top' | 'bottom' = 'bottom') => {
        target.removeAttribute('title');
        lightboxTips.push(...createTippy(target, { content, placement, touch: false, zIndex: 100002, appendTo: () => document.body }));
    };
    addLightboxTip(copyBtn, '分享链接');
    addLightboxTip(openLink, '查看原图');
    addLightboxTip(closeBtn, '关闭 (Esc)');
    addLightboxTip(prev, '上一张 (←)', 'top');
    addLightboxTip(next, '下一张 (→)', 'top');
    addLightboxTip(zoomOut, '缩小', 'top');
    addLightboxTip(zoomIn, '放大', 'top');
    addLightboxTip(oneBtn, '复位 100%', 'top');

    stage.append(stageTop, frame, prev, next, zoomPill, progress);

    const side = el('aside', 'plb-side');
    const sheetGrabber = el('button', 'plb-sheet-grabber');
    sheetGrabber.type = 'button';
    sheetGrabber.setAttribute('aria-label', '收起照片信息');
    sheetGrabber.title = '收起照片信息';
    const sideHead = el('div', 'plb-side-head');
    const tabs = el('div', 'plb-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '照片详情');
    const infoTab = el('button', 'plb-tab is-active');
    infoTab.type = 'button';
    infoTab.setAttribute('role', 'tab');
    infoTab.setAttribute('aria-selected', 'true');
    infoTab.append(document.createTextNode('照片信息'));
    const commentTab = el('button', 'plb-tab');
    commentTab.type = 'button';
    commentTab.setAttribute('role', 'tab');
    commentTab.setAttribute('aria-selected', 'false');
    commentTab.append(document.createTextNode('评论'));
    // 全端统一：底栏只留「照片信息 / 评论」，分享 / 原图 / 关闭固定在照片区右上角
    tabs.append(infoTab, commentTab);
    topActions.append(copyBtn, openLink, closeBtn);
    sideHead.append(tabs);

    const paneInfo = el('div', 'plb-pane plb-pane-info');
    paneInfo.setAttribute('role', 'tabpanel');
    const infoBody = el('div', 'plb-scroll');
    paneInfo.append(infoBody);
    const paneComments = el('div', 'plb-pane plb-pane-comments');
    paneComments.setAttribute('role', 'tabpanel');
    paneComments.hidden = true;
    const commentsEl = el('div', 'plb-comments');
    const commentsHint = el('p', 'plb-comments-hint');
    commentsHint.textContent = '评论由 Artalk 提供，切到本页时按需加载。';
    paneComments.append(commentsEl, commentsHint);
    side.append(sheetGrabber, sideHead, paneInfo, paneComments);

    body.append(stage);

    const film = el('footer', 'plb-film');
    const filmTrack = el('div', 'plb-film-track');
    film.append(filmTrack);

    // 底部胶片条：支持鼠标滚轮横向滚动 + 鼠标左键按住拖拽滚动（不误触发点击切图）
    filmTrack.addEventListener(
        'wheel',
        (event) => {
            const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
            if (!delta) return;
            event.preventDefault();
            event.stopPropagation();
            filmTrack.scrollLeft += delta;
        },
        { passive: false }
    );

    let filmDragging = false;
    let filmDragged = false;
    let filmDragStartX = 0;
    let filmDragStartScroll = 0;

    filmTrack.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || event.pointerType !== 'mouse') return;
        filmDragging = true;
        filmDragged = false;
        filmDragStartX = event.clientX;
        filmDragStartScroll = filmTrack.scrollLeft;
    });

    filmTrack.addEventListener('pointermove', (event) => {
        if (!filmDragging) return;
        const dx = event.clientX - filmDragStartX;
        if (!filmDragged && Math.abs(dx) > 4) {
            filmDragged = true;
            filmTrack.classList.add('is-dragging');
            filmTrack.setPointerCapture?.(event.pointerId);
        }
        if (filmDragged) {
            filmTrack.scrollLeft = filmDragStartScroll - dx;
        }
    });

    const endFilmDrag = (event: PointerEvent) => {
        if (!filmDragging) return;
        filmDragging = false;
        filmTrack.classList.remove('is-dragging');
        if (filmTrack.hasPointerCapture?.(event.pointerId)) {
            filmTrack.releasePointerCapture(event.pointerId);
        }
    };
    filmTrack.addEventListener('pointerup', endFilmDrag);
    filmTrack.addEventListener('pointercancel', endFilmDrag);
    filmTrack.addEventListener(
        'click',
        (event) => {
            if (!filmDragged) return;
            event.preventDefault();
            event.stopPropagation();
            filmDragged = false;
        },
        true
    );

    const toast = el('div', 'plb-toast');
    toast.hidden = true;

    // 侧栏是独立的一列：从顶栏下方一直到底边，胶片条只铺在图片列下面
    root.append(ambientWrap, veil, body, side, film, toast);
    document.body.appendChild(root);

    const applyTransform = () => {
        frame.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
        zoomLabel.textContent = `${Math.round(scale * 100)}%`;
        root.classList.toggle('is-zoomed', scale > 1.01);
        root.classList.toggle('is-scaled', Math.abs(scale - 1) > 0.01);
    };

    /** 放大态平移边界：只允许在照片自身范围内移动，缩回 100% 时自动归零 */
    const clampPan = () => {
        const img = frame.querySelector<HTMLImageElement>('.plb-slide.is-current .plb-img');
        if (!img || !img.naturalWidth || !img.naturalHeight) return;
        const boxW = img.clientWidth;
        const boxH = img.clientHeight;
        if (!boxW || !boxH) return;
        const fit = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight);
        const scaledW = img.naturalWidth * fit * scale;
        const scaledH = img.naturalHeight * fit * scale;
        const stageW = stage.clientWidth;
        const stageH = stage.clientHeight;
        const limitX = Math.max(0, (scaledW - stageW) / 2);
        const limitY = Math.max(0, (scaledH - stageH) / 2);
        tx = Math.max(-limitX, Math.min(limitX, tx));
        ty = Math.max(-limitY, Math.min(limitY, ty));
    };

    const setZoom = (value: number, anchorX?: number, anchorY?: number) => {
        const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
        const rect = stage.getBoundingClientRect();
        const ax = anchorX ?? rect.left + rect.width / 2;
        const ay = anchorY ?? rect.top + rect.height / 2;
        const cx = ax - rect.left - rect.width / 2;
        const cy = ay - rect.top - rect.height / 2;
        const worldX = (cx - tx) / scale;
        const worldY = (cy - ty) / scale;
        scale = clamped;
        tx = cx - worldX * scale;
        ty = cy - worldY * scale;
        clampPan();
        applyTransform();
        if (scale > 1.05) kickOriginal?.();
    };

    const resetTransform = (animate = false) => {
        scale = 1;
        tx = 0;
        ty = 0;
        clampPan();
        frame.style.transition = animate ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
        applyTransform();
        if (animate) {
            window.setTimeout(() => {
                if (parts) parts.frame.style.transition = '';
            }, 260);
        }
    };

    let toastTimer = 0;
    const showToast = (text: string) => {
        toast.textContent = text;
        toast.hidden = false;
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
            toast.hidden = true;
        }, 1600);
    };

    const close = () => {
        if (!isOpen) return;
        isOpen = false;
        loadToken += 1;
        window.clearTimeout(originalTimer);
        window.clearTimeout(leaveTimer);
        originalTimer = 0;
        leaveTimer = 0;
        originalAbort?.abort();
        originalAbort = null;
        kickOriginal = null;
        setProgress(false);
        destroyComments();
        root.classList.remove('is-open');
        document.documentElement.classList.remove('plb-open');
        window.setTimeout(() => {
            if (!parts || isOpen) return;
            parts.root.hidden = true;
            for (const layer of parts.layers) {
                layer.el.hidden = true;
                layer.el.classList.remove('is-current', 'is-leaving', 'is-base');
                clearLayerImg(layer);
            }
            resetTransform(false);
        }, 200);
        lastFocus?.focus?.({ preventScroll: true });
        lastFocus = null;
        document.dispatchEvent(new CustomEvent('photo-lightbox:close'));
    };

    copyBtn.addEventListener('click', () => {
        const photo = photos[index];
        if (!photo) return;
        const url = new URL(`${window.location.origin}/photos/`);
        const slug = albumSlugOf(photo);
        if (slug) url.searchParams.set('album', slug);
        url.searchParams.set('p', photo.id);
        const text = url.toString();
        const fallback = () => showToast('复制失败，可手动复制地址栏链接');
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).then(() => showToast('链接已复制'), fallback);
        } else {
            fallback();
        }
    });
    closeBtn.addEventListener('click', close);
    veil.addEventListener('click', close);
    prev.addEventListener('click', () => setPhoto(index - 1, -1, true));
    next.addEventListener('click', () => setPhoto(index + 1, 1, true));
    zoomOut.addEventListener('click', () => setZoom(scale - 0.5));
    zoomIn.addEventListener('click', () => setZoom(scale + 0.5));
    // 1:1 作为「复位」：回到适配视口的 100%，工具条随隐藏
    oneBtn.addEventListener('click', () => resetTransform(true));

    stage.addEventListener(
        'wheel',
        (event) => {
            event.preventDefault();
            setZoom(scale * Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
        },
        { passive: false }
    );

    stage.addEventListener('dblclick', (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, .plb-nav, .plb-zoom-pill')) return;
        event.preventDefault();
        if (scale > 1.01) resetTransform(true);
        else setZoom(2.5, event.clientX, event.clientY);
    });

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let moved = 0;
    let swipeStartX = 0;
    let swipeDx = 0;
    let swiping = false;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDistance = 0;
    let pinchMidX = 0;
    let pinchMidY = 0;

    stage.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, .plb-nav, .plb-zoom-pill')) return;
        event.preventDefault();
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
            pinchMidX = (a.x + b.x) / 2;
            pinchMidY = (a.y + b.y) / 2;
            dragging = false;
            if (swiping) {
                swiping = false;
                frame.style.transition = '';
                frame.style.transform = '';
            }
            return;
        }
        dragging = true;
        lastX = event.clientX;
        lastY = event.clientY;
        moved = 0;
        swipeStartX = event.clientX;
        swipeDx = 0;
        swiping = scale <= 1.01;
        try {
            stage.setPointerCapture(event.pointerId);
        } catch {
            // 合成事件/边界情况下拿不到捕获时，仍可在舞台内拖动
        }
        stage.classList.add('is-dragging');
    });

    stage.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;
            if (pinchDistance > 0) setZoom(scale * (distance / pinchDistance), midX, midY);
            tx += midX - pinchMidX;
            ty += midY - pinchMidY;
            applyTransform();
            pinchDistance = distance;
            pinchMidX = midX;
            pinchMidY = midY;
            moved = 10;
            return;
        }
        if (!dragging) return;
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        moved += Math.hypot(dx, dy);
        if (scale > 1.01) {
            event.preventDefault();
            tx += dx;
            ty += dy;
            clampPan();
            applyTransform();
        } else if (swiping) {
            event.preventDefault();
            swipeDx = event.clientX - swipeStartX;
            const follow = Math.max(-80, Math.min(80, swipeDx * 0.35));
            frame.style.transition = 'none';
            frame.style.transform = `translate3d(${follow.toFixed(1)}px, 0, 0)`;
        }
    });

    const endDrag = (event: PointerEvent) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinchDistance = 0;
        dragging = false;
        if (swiping) {
            const dx = swipeDx;
            swiping = false;
            swipeDx = 0;
            frame.style.transition = '';
            frame.style.transform = '';
            if (Math.abs(dx) > 50) {
                const dir = dx < 0 ? 1 : -1;
                setPhoto(index + dir, dir, true);
            } else {
                frame.style.transition = 'transform 180ms ease';
                window.setTimeout(() => {
                    if (parts) parts.frame.style.transition = '';
                }, 200);
            }
        }
        if (stage.hasPointerCapture?.(event.pointerId)) {
            stage.releasePointerCapture(event.pointerId);
        }
        stage.classList.remove('is-dragging');
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);

    // 左右切图按钮：闲置约 1.9s 自动淡出，指针移动/触控/键盘/悬停都会唤醒
    let navIdleTimer = 0;
    const stopNav = () => {
        window.clearTimeout(navIdleTimer);
        navIdleTimer = 0;
    };
    const wakeNav = () => {
        if (!isOpen) return;
        root.classList.add('is-nav-active');
        stopNav();
        navIdleTimer = window.setTimeout(() => {
            navIdleTimer = 0;
            if (!isOpen) return;
            if (prev.matches(':hover') || next.matches(':hover')) return;
            if (document.activeElement === prev || document.activeElement === next) return;
            root.classList.remove('is-nav-active');
        }, 1900);
    };
    root.addEventListener('pointermove', wakeNav, { passive: true });
    root.addEventListener('pointerdown', wakeNav, { passive: true });
    for (const nav of [prev, next]) {
        nav.addEventListener('mouseenter', () => {
            stopNav();
            root.classList.add('is-nav-active');
        });
        nav.addEventListener('mouseleave', wakeNav);
        nav.addEventListener('focus', wakeNav);
        nav.addEventListener('click', wakeNav);
    }

    const onKeydown = (event: KeyboardEvent) => {
        if (!isOpen) return;
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            wakeNav();
            setPhoto(index - 1, -1, true);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            wakeNav();
            setPhoto(index + 1, 1, true);
        } else if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            setZoom(scale + 0.5);
        } else if (event.key === '-') {
            event.preventDefault();
            setZoom(scale - 0.5);
        } else if (event.key === '0') {
            event.preventDefault();
            resetTransform(true);
        }
    };
    window.addEventListener('keydown', onKeydown);
    activeKeydown = onKeydown;

    const syncTabs = () => {
        const open = root.classList.contains('is-card-open');
        for (const [button, name] of [
            [infoTab, 'info'],
            [commentTab, 'comments']
        ] as const) {
            const isActive = open && name === activeTab;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
        }
    };

    const setTab = (tab: 'info' | 'comments') => {
        activeTab = tab;
        paneInfo.hidden = tab !== 'info';
        paneComments.hidden = tab !== 'comments';
        syncTabs();
        if (tab === 'comments') void ensureComments();
    };

    // 点 tab 弹出卡片；再点同一个 tab 收起
    const toggleTab = (tab: 'info' | 'comments') => {
        const open = root.classList.contains('is-card-open');
        if (!open) {
            root.classList.add('is-card-open');
            setTab(tab);
            return;
        }
        if (activeTab === tab) {
            root.classList.remove('is-card-open');
            syncTabs();
            return;
        }
        setTab(tab);
    };
    const collapseSheet = () => {
        if (!root.classList.contains('is-card-open')) return;
        root.classList.remove('is-card-open');
        syncTabs();
    };
    sheetGrabber.addEventListener('click', (event) => {
        event.stopPropagation();
        collapseSheet();
    });

    // 顶部区域下拉 > 48px 直接收起卡片（点按 Tab 仍按点击处理）
    let sheetDragging = false;
    let sheetStartY = 0;
    const onSheetMove = (event: PointerEvent) => {
        if (!sheetDragging) return;
        if (event.clientY - sheetStartY > 48) {
            sheetDragging = false;
            collapseSheet();
        }
    };
    const onSheetEnd = () => {
        sheetDragging = false;
    };
    sideHead.addEventListener('pointerdown', (event) => {
        if (!root.classList.contains('is-card-open') || event.button !== 0) return;
        sheetDragging = true;
        sheetStartY = event.clientY;
    });
    window.addEventListener('pointermove', onSheetMove, { passive: true });
    window.addEventListener('pointerup', onSheetEnd, { passive: true });
    window.addEventListener('pointercancel', onSheetEnd, { passive: true });
    sheetDragCleanup = () => {
        window.removeEventListener('pointermove', onSheetMove);
        window.removeEventListener('pointerup', onSheetEnd);
        window.removeEventListener('pointercancel', onSheetEnd);
    };

    infoTab.addEventListener('click', () => toggleTab('info'));
    commentTab.addEventListener('click', () => toggleTab('comments'));
    (root as HTMLDivElement & { _syncTabs?: () => void })._syncTabs = syncTabs;
    (root as HTMLDivElement & { _setTab?: (tab: 'info' | 'comments') => void })._setTab = setTab;

    controls = { close, setZoom, resetTransform };

    return {
        root,
        ambient: [ambientA, ambientB],
        layers: [layerA, layerB],
        frame,
        stage,
        count,
        toast,
        filmTrack,
        panes: { info: paneInfo, comments: paneComments },
        infoBody,
        commentsEl,
        copyBtn,
        openLink,
        closeBtn,
        zoomLabel,
        tabs: { info: infoTab, comments: commentTab },
        prevNav: prev,
        nextNav: next,
        progress,
        progressPct,
        progressBytes,
        progressTitle,
        wakeNav,
        stopNav,
        destroyTips: () => {
            lightboxTips.forEach((tip) => tip.destroy());
            lightboxTips.length = 0;
        }
    };
}

// ---------------- 相邻照片预取 ----------------

const prefetched = new Map<string, HTMLImageElement>();

function prefetchNeighbors(): void {
    // 只预取相邻照片的缩略图：翻页先有图，又不平白吃掉原图流量
    for (const offset of [1, -1]) {
        const neighbor = photos[index + offset];
        if (!neighbor || prefetched.has(neighbor.id)) continue;
        const url = neighbor.thumbUrl || neighbor.originalUrl;
        if (!url) continue;
        const img = new Image();
        img.decoding = 'async';
        img.loading = 'lazy';
        img.src = url;
        void img.decode?.().catch(() => {});
        prefetched.set(neighbor.id, img);
        if (prefetched.size > 12) {
            const oldest = prefetched.keys().next().value;
            if (oldest) prefetched.delete(oldest);
        }
    }
}

// ---------------- 切图 ----------------

function setPhoto(nextIndex: number, direction: number, animate = true): void {
    if (!parts || photos.length === 0) return;
    const clamped = Math.max(0, Math.min(photos.length - 1, nextIndex));
    const changed = clamped !== index;
    index = clamped;
    const photo = photos[index];
    const token = ++loadToken;

    window.clearTimeout(leaveTimer);
    leaveTimer = 0;
    window.clearTimeout(originalTimer);
    originalTimer = 0;
    originalAbort?.abort();
    originalAbort = null;
    kickOriginal = null;

    const cachedOriginal = originalBlobCache.get(photo.id) || '';
    const initialSrc = cachedOriginal || photo.thumbUrl || photo.originalUrl;

    const currentLayer = parts.layers[layerIndex];
    const otherLayer = parts.layers[layerIndex === 0 ? 1 : 0];
    const isThumbPreview = Boolean(photo.originalUrl && !cachedOriginal && photo.originalUrl !== photo.thumbUrl);
    if (!changed) {
        currentLayer.el.hidden = false;
        currentLayer.el.classList.remove('is-leaving', 'is-base');
        currentLayer.img.classList.toggle('is-thumb', isThumbPreview);
        currentLayer.img.src = initialSrc;
        currentLayer.el.classList.add('is-current');
        otherLayer.el.hidden = true;
        otherLayer.el.classList.remove('is-current', 'is-leaving', 'is-base');
        clearLayerImg(otherLayer);
    } else {
        const nextLayer = otherLayer;
        controls?.resetTransform(false);
        nextLayer.el.hidden = false;
        if (animate) {
            // 旧图保持不透明垫底，新图在上层滑入并淡入；两层同时半透明会漏出氛围背景
            currentLayer.el.classList.remove('is-current');
            currentLayer.el.classList.add('is-base');
            nextLayer.el.style.transition = 'none';
            nextLayer.el.classList.remove('is-current', 'is-leaving', 'is-base');
            nextLayer.el.style.setProperty('--in-x', direction > 0 ? '32px' : '-32px');
            void nextLayer.el.offsetWidth;
            nextLayer.el.style.transition = '';
        } else {
            currentLayer.el.hidden = true;
            currentLayer.el.classList.remove('is-current', 'is-leaving', 'is-base');
            clearLayerImg(currentLayer);
            nextLayer.el.classList.remove('is-leaving', 'is-base');
        }
        nextLayer.img.classList.toggle('is-thumb', isThumbPreview);
        nextLayer.img.src = initialSrc;
        nextLayer.el.classList.add('is-current');
        layerIndex = layerIndex === 0 ? 1 : 0;
        if (animate) {
            const prevLayer = currentLayer;
            leaveTimer = window.setTimeout(() => {
                leaveTimer = 0;
                if (!parts || prevLayer.el.classList.contains('is-current')) return;
                // 收起旧图前先确保新图已经完全不透明，避免末帧透出氛围背景
                const active = parts.layers[layerIndex]?.el;
                if (active) {
                    active.style.transition = 'none';
                    active.style.opacity = '1';
                    void active.offsetWidth;
                    active.style.transition = '';
                    active.style.opacity = '';
                }
                prevLayer.el.hidden = true;
                prevLayer.el.classList.remove('is-leaving', 'is-base');
                clearLayerImg(prevLayer);
            }, 300);
        }
    }

    const activeImg = parts.layers[layerIndex].img;
    parts.count.textContent = `${index + 1} / ${photos.length}`;
    parts.prevNav.hidden = index <= 0;
    parts.nextNav.hidden = index >= photos.length - 1;
    parts.openLink.href = photo.originalUrl;
    activeImg.alt = photo.title || '相册照片';
    naturalScale = Math.max(1, (Number(photo.width) || 1) / Math.max(parts.frame.clientWidth, 1));
    setAmbient(photo, !animate);
    renderInfo(photo);
    syncFilmActive();
    centerFilm();
    if (activeTab === 'comments') void ensureComments();

    const needOriginal = Boolean(photo.originalUrl && !cachedOriginal && photo.originalUrl !== photo.thumbUrl);
    if (!needOriginal) {
        setProgress(false);
        prefetchNeighbors();
        return;
    }

    let started = false;
    const swapOriginal = (src: string, naturalWidth?: number) => {
        if (!parts || token !== loadToken || !isOpen) return;
        const target = parts.layers[layerIndex].img;
        target.src = src;
        target.classList.remove('is-thumb');
        if (naturalWidth) {
            naturalScale = Math.max(1, naturalWidth / Math.max(parts.frame.clientWidth, 1));
        }
        setProgress(false);
    };

    const fallbackImageLoad = () => {
        if (token !== loadToken || !isOpen) return;
        setProgress(true, null);
        const pre = new Image();
        pre.decoding = 'async';
        pre.onload = () => swapOriginal(photo.originalUrl, pre.naturalWidth);
        pre.onerror = () => {
            if (token === loadToken) {
                parts?.layers[layerIndex].img.classList.remove('is-thumb');
                setProgress(false);
            }
        };
        pre.src = photo.originalUrl;
    };

    const startOriginal = () => {
        if (started || token !== loadToken || !isOpen) return;
        started = true;
        originalTimer = 0;
        const ac = new AbortController();
        originalAbort = ac;
        setProgress(true, 0);

        fetch(photo.originalUrl, { signal: ac.signal, mode: 'cors' })
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const total = Number(res.headers.get('content-length') || 0);
                if (!res.body) {
                    const blob = await res.blob();
                    return blob;
                }
                const reader = res.body.getReader();
                const chunks: BlobPart[] = [];
                let loaded = 0;
                if (total <= 0) setProgress(true, null);
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (token !== loadToken || !isOpen) {
                        reader.cancel().catch(() => {});
                        return null;
                    }
                    chunks.push(value);
                    loaded += value.byteLength;
                    if (total > 0) setProgress(true, (loaded / total) * 100, loaded, total);
                }
                return new Blob(chunks, { type: res.headers.get('content-type') || 'image/jpeg' });
            })
            .then(async (blob) => {
                if (!blob || token !== loadToken || !isOpen) return;
                const objectUrl = URL.createObjectURL(blob);
                const pre = new Image();
                pre.decoding = 'async';
                pre.src = objectUrl;
                try {
                    await pre.decode();
                } catch {
                    // 解码失败仍尝试直接切换
                }
                if (token !== loadToken || !isOpen) {
                    URL.revokeObjectURL(objectUrl);
                    return;
                }
                cacheOriginalUrl(photo.id, objectUrl);
                swapOriginal(objectUrl, pre.naturalWidth);
            })
            .catch((err) => {
                if (ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
                // CORS 或流读取受限时无缝退回 Image 预加载
                fallbackImageLoad();
            });
    };

    kickOriginal = startOriginal;
    originalTimer = window.setTimeout(startOriginal, 120);
    prefetchNeighbors();
}

// ---------------- 评论 ----------------

function destroyComments(): void {
    try {
        artalkThread?.destroy?.();
    } catch {
        // ignore
    }
    artalkThread = null;
    artalkKey = '';
    artalkLoading = false;
    if (parts) {
        parts.commentsEl.replaceChildren();
        const hint = parts.panes.comments.querySelector<HTMLElement>('.plb-comments-hint');
        if (hint) hint.hidden = false;
    }
}

async function ensureComments(): Promise<void> {
    if (!parts || !isOpen) return;
    const photo = photos[index];
    if (!photo) return;
    const key = commentKey(photo);
    if (artalkKey === key && artalkThread) return;
    if (artalkLoading) return;
    artalkLoading = true;
    destroyComments();
    artalkLoading = true;
    const target = parts.commentsEl;
    const hint = parts.panes.comments.querySelector<HTMLElement>('.plb-comments-hint');
    if (hint) {
        hint.hidden = false;
        hint.textContent = '评论加载中…';
    }
    try {
        const { mountArtalkThread } = await import('./artalk-thread');
        if (!parts || !isOpen || commentKey(photos[index]) !== key) {
            artalkLoading = false;
            return;
        }
        artalkThread = mountArtalkThread(target, key, (message) => {
            if (!parts || commentKey(photos[index]) !== key) return;
            const node = parts.panes.comments.querySelector<HTMLElement>('.plb-comments-hint');
            if (!node) return;
            node.hidden = false;
            node.textContent = `评论服务暂时不可用：${message}`;
        });
        artalkKey = key;
        if (hint) hint.hidden = true;
    } catch {
        if (hint) hint.textContent = '评论加载失败，稍后再试。';
    } finally {
        artalkLoading = false;
    }
}

// ---------------- 对外接口 ----------------

export function openPhotoLightbox(
    list: PhotoItem[],
    startIndex = 0,
    titles: Record<string, string> = {},
    options: { onAlbumSelect?: (slug: string) => void } = {}
): void {
    if (parts && !parts.root.isConnected) resetPhotoLightbox();
    if (list.length === 0) return;
    photos = list;
    albumTitles = titles;
    albumSelectHandler = options.onAlbumSelect ?? null;
    if (!parts) parts = build();
    ambientBase = -1;
    ambientBusy = false;
    ambientPending = null;
    ambientToken += 1;
    for (const layer of parts.ambient) {
        layer.hidden = true;
        layer.removeAttribute('src');
        layer.classList.remove('is-current', 'is-visible');
    }
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    isOpen = true;
    index = -1;
    layerIndex = 0;
    parts.root.hidden = false;
    parts.root.classList.add('is-open');
    parts.root.classList.toggle('is-card-open', window.innerWidth >= 928);
    parts.wakeNav();
    (parts.root as HTMLDivElement & { _syncTabs?: () => void })._syncTabs?.();
    document.documentElement.classList.add('plb-open');
    controls?.resetTransform(false);
    controls?.setZoom(1);
    renderFilm();
    setPhoto(Math.max(0, Math.min(list.length - 1, startIndex)), 1, false);
    const root = parts.root as HTMLDivElement & { _setTab?: (tab: 'info' | 'comments') => void };
    root._setTab?.('info');
    parts.root.focus({ preventScroll: true });
    document.addEventListener('astro:before-swap', resetPhotoLightbox, { once: true });
}

export function closePhotoLightbox(): void {
    controls?.close();
}

export function resetPhotoLightbox(): void {
    parts?.destroyTips();
    parts?.stopNav();
    window.clearTimeout(originalTimer);
    window.clearTimeout(leaveTimer);
    originalTimer = 0;
    leaveTimer = 0;
    originalAbort?.abort();
    originalAbort = null;
    kickOriginal = null;
    loadToken += 1;
    isOpen = false;
    ambientToken += 1;
    ambientBusy = false;
    ambientPending = null;
    ambientBase = -1;
    destroyComments();
    for (const url of originalBlobCache.values()) URL.revokeObjectURL(url);
    originalBlobCache.clear();
    if (activeKeydown) {
        window.removeEventListener('keydown', activeKeydown);
        activeKeydown = null;
    }
    photos = [];
    albumSelectHandler = null;
    index = -1;
    layerIndex = 0;
    scale = 1;
    tx = 0;
    ty = 0;
    activeTab = 'info';
    document.documentElement.classList.remove('plb-open');
    sheetDragCleanup?.();
    sheetDragCleanup = null;
    document.querySelectorAll('.plb').forEach((node) => node.remove());
    parts = null;
    controls = null;
    lastFocus = null;
}
