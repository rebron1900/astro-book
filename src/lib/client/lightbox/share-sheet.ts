/**
 * 灯箱分享面板：选 V1–V4 样式 → 生成预览 → 系统分享 / 保存图片 / 复制链接。
 *
 * 模块只负责 DOM、状态与导出动作；具体画布绘制在 share-card.ts。
 */
import type { PhotoItem } from '../../photos/types';
import { el } from './dom';
import { icon } from './icons';
import {
    SHARE_CARD_STYLES,
    loadShareFont,
    loadShareImage,
    renderShareCard,
    type ShareCardRenderInput,
    type ShareCardStyleId,
    type ShareImageAsset
} from './share-card';

export interface ShareSheetOptions {
    /** 挂载点：灯箱根节点（position: fixed 的 .plb）。 */
    mount: HTMLElement;
    getAlbumTitle: (photo: PhotoItem) => string;
    getLink: (photo: PhotoItem) => string;
    notify: (text: string) => void;
    signal?: AbortSignal;
}

export interface ShareSheetController {
    open: (photo: PhotoItem) => void;
    close: () => void;
    destroy: () => void;
    isOpen: () => boolean;
}

const STYLE_STORAGE_KEY = 'plb-share-style';

function readPreferredStyle(): ShareCardStyleId {
    try {
        if (typeof localStorage === 'undefined') return 'v1';
        const value = localStorage.getItem(STYLE_STORAGE_KEY);
        if (value && SHARE_CARD_STYLES.some((style) => style.id === value)) return value as ShareCardStyleId;
    } catch {
        // 隐私模式等场景忽略
    }
    return 'v1';
}

function writePreferredStyle(style: ShareCardStyleId): void {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STYLE_STORAGE_KEY, style);
    } catch {
        // ignore
    }
}

function supportsFileShare(): boolean {
    try {
        if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
            return false;
        }
        const probe = new File([''], 'share.jpg', { type: 'image/jpeg' });
        return navigator.canShare({ files: [probe] });
    } catch {
        return false;
    }
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise((resolve, reject) => {
        if (typeof canvas.toBlob !== 'function') {
            reject(new Error('toBlob unavailable'));
            return;
        }
        canvas.toBlob(
            (blob) => {
                if (blob) resolve(blob);
                else reject(new Error('toBlob failed'));
            },
            'image/jpeg',
            0.92
        );
    });
}

export function createShareSheet(options: ShareSheetOptions): ShareSheetController {
    const { mount, getAlbumTitle, getLink, notify, signal } = options;

    const root = el('div', 'plb-share');
    root.hidden = true;

    const veil = el('div', 'plb-share-veil');
    veil.setAttribute('aria-hidden', 'true');

    const sheet = el('div', 'plb-share-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', '分享照片');
    sheet.tabIndex = -1;

    const head = el('div', 'plb-share-head');
    const titles = el('div', 'plb-share-titles');
    const titleEl = el('div', 'plb-share-title');
    titleEl.textContent = '分享照片';
    const subtitle = el('div', 'plb-share-subtitle');
    subtitle.textContent = '选一种样式，生成分享图';
    titles.append(titleEl, subtitle);
    const closeBtn = el('button', 'plb-share-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭分享');
    closeBtn.append(icon('close', 16));
    head.append(titles, closeBtn);

    const linkBar = el('div', 'plb-share-link');
    const linkLabel = el('div', 'plb-share-link-label');
    linkLabel.textContent = '分享链接';
    const linkBox = el('div', 'plb-share-link-box');
    const linkText = el('span', 'plb-share-link-url');
    const linkCopyBtn = el('button', 'plb-share-link-copy');
    linkCopyBtn.type = 'button';
    linkCopyBtn.setAttribute('aria-label', '复制链接');
    linkCopyBtn.append(icon('copy', 16));
    linkBox.append(linkText, linkCopyBtn);
    linkBar.append(linkLabel, linkBox);

    const previewWrap = el('div', 'plb-share-preview');
    const previewCanvas = el('canvas', 'plb-share-canvas');
    previewCanvas.setAttribute('aria-label', '分享图预览');
    const stateEl = el('div', 'plb-share-state');
    stateEl.textContent = '正在生成预览…';
    previewWrap.append(previewCanvas, stateEl);

    const styleList = el('div', 'plb-share-styles');
    styleList.setAttribute('role', 'radiogroup');
    styleList.setAttribute('aria-label', '分享图样式');
    const styleButtons = new Map<ShareCardStyleId, { button: HTMLButtonElement; canvas: HTMLCanvasElement }>();
    for (const style of SHARE_CARD_STYLES) {
        const button = el('button', 'plb-share-style');
        button.type = 'button';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', 'false');
        button.dataset.style = style.id;
        const thumbBox = el('span', 'plb-share-style-thumb');
        const thumb = el('canvas', 'plb-share-style-canvas');
        thumb.setAttribute('aria-hidden', 'true');
        thumbBox.append(thumb);
        const name = el('span', 'plb-share-style-name');
        name.textContent = style.name;
        button.append(thumbBox, name);
        button.addEventListener('click', () => selectStyle(style.id, true), { signal });
        styleList.append(button);
        styleButtons.set(style.id, { button, canvas: thumb });
    }

    const makeChannel = (iconName: string, label: string, channel: string): HTMLButtonElement => {
        const button = el('button', 'plb-share-channel');
        button.type = 'button';
        button.dataset.channel = channel;
        button.setAttribute('aria-label', label);
        const name = el('span', 'plb-share-channel-name');
        name.textContent = label;
        button.append(icon(iconName, 19), name);
        return button;
    };

    const actions = el('div', 'plb-share-channels');
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', '分享渠道');
    const shareBtn = makeChannel('share', '系统分享', 'system');
    const twitterBtn = makeChannel('twitter', 'Twitter', 'twitter');
    const telegramBtn = makeChannel('telegram', 'Telegram', 'telegram');
    const weiboBtn = makeChannel('weibo', '微博', 'weibo');
    const downloadBtn = makeChannel('download', '保存图片', 'save');
    const channelButtons = [shareBtn, twitterBtn, telegramBtn, weiboBtn, downloadBtn];
    actions.append(...channelButtons);

    sheet.append(head, linkBar, previewWrap, styleList, actions);
    root.append(veil, sheet);
    mount.append(root);

    let isSheetOpen = false;
    let token = 0;
    let currentPhoto: PhotoItem | null = null;
    let asset: ShareImageAsset | null = null;
    let renderInput: ShareCardRenderInput | null = null;
    let selectedStyle: ShareCardStyleId = readPreferredStyle();
    let renderedKey = '';
    let blobCache: { key: string; blob: Blob } | null = null;
    let busy = false;

    const setState = (text: string) => {
        stateEl.textContent = text;
        stateEl.hidden = !text;
        previewWrap.classList.toggle('is-loading', Boolean(text));
    };

    const syncStyleButtons = () => {
        for (const [id, item] of styleButtons) {
            const active = id === selectedStyle;
            item.button.classList.toggle('is-active', active);
            item.button.setAttribute('aria-checked', active ? 'true' : 'false');
        }
    };

    const setBusy = (value: boolean) => {
        busy = value;
        for (const btn of [shareBtn, downloadBtn]) {
            btn.disabled = value;
        }
        sheet.classList.toggle('is-busy', value);
    };

    let copyResetTimer = 0;
    const setCopyState = (copied: boolean) => {
        linkCopyBtn.replaceChildren(icon(copied ? 'check' : 'copy', 16));
        linkCopyBtn.setAttribute('aria-label', copied ? '已复制' : '复制链接');
        linkCopyBtn.classList.toggle('is-copied', copied);
    };

    const releaseAsset = () => {
        asset?.cleanup();
        asset = null;
        renderInput = null;
        blobCache = null;
        renderedKey = '';
    };

    const drawThumbnails = () => {
        if (!renderInput) return;
        for (const style of SHARE_CARD_STYLES) {
            const item = styleButtons.get(style.id);
            if (!item) continue;
            try {
                renderShareCard(item.canvas, style.id, renderInput, { scale: 240 / 1200 });
                item.canvas.classList.add('is-ready');
            } catch {
                item.canvas.classList.remove('is-ready');
            }
        }
    };

    const drawPreview = () => {
        if (!renderInput || !currentPhoto) return;
        try {
            renderShareCard(previewCanvas, selectedStyle, renderInput);
            renderedKey = `${currentPhoto.id}:${selectedStyle}`;
            previewWrap.classList.add('is-ready');
            setState('');
        } catch {
            setState('分享图生成失败，请重试');
        }
    };

    const selectStyle = (styleId: ShareCardStyleId, fromUser: boolean) => {
        if (selectedStyle === styleId && !fromUser) return;
        selectedStyle = styleId;
        syncStyleButtons();
        writePreferredStyle(styleId);
        if (renderInput) drawPreview();
    };

    const filenameFor = (style: ShareCardStyleId) => {
        const id = currentPhoto?.id || 'photo';
        return `1900.live-${id}-${style}.jpg`;
    };

    const ensureBlob = async (style: ShareCardStyleId): Promise<Blob> => {
        if (!currentPhoto || !renderInput) throw new Error('share card not ready');
        const key = `${currentPhoto.id}:${style}`;
        if (blobCache && blobCache.key === key) return blobCache.blob;
        let canvas = previewCanvas;
        if (renderedKey !== key) {
            canvas = document.createElement('canvas');
            renderShareCard(canvas, style, renderInput);
        }
        const blob = await canvasToJpeg(canvas);
        blobCache = { key, blob };
        return blob;
    };

    const triggerDownload = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    const handleDownload = async () => {
        if (busy || !currentPhoto || !renderInput) return;
        setBusy(true);
        try {
            const style = selectedStyle;
            const blob = await ensureBlob(style);
            triggerDownload(blob, filenameFor(style));
            notify('已开始保存图片');
        } catch {
            notify('保存失败，请稍后重试');
        } finally {
            setBusy(false);
        }
    };

    const handleShare = async () => {
        if (busy || !currentPhoto || !renderInput) return;
        setBusy(true);
        try {
            const photo = currentPhoto;
            const style = selectedStyle;
            const blob = await ensureBlob(style);
            const filename = filenameFor(style);
            const file = new File([blob], filename, { type: 'image/jpeg' });
            const title = photo.title || '1900.live';
            if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
                try {
                    await navigator.share({
                        files: [file],
                        title,
                        text: `看看这张漂亮的照片：${title}`,
                        url: getLink(photo)
                    });
                    notify('已打开系统分享');
                } catch (error) {
                    if (error instanceof DOMException && error.name === 'AbortError') return;
                    triggerDownload(blob, filename);
                    notify('已改为保存图片');
                }
            } else {
                triggerDownload(blob, filename);
                notify('已开始保存图片');
            }
        } catch {
            notify('分享失败，请稍后重试');
        } finally {
            setBusy(false);
        }
    };

    const handleCopy = async () => {
        const photo = currentPhoto;
        if (!photo) return;
        const text = getLink(photo);
        const fallback = () => {
            setCopyState(false);
            notify('复制失败，可手动长按链接复制');
        };
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                setCopyState(true);
                window.clearTimeout(copyResetTimer);
                copyResetTimer = window.setTimeout(() => setCopyState(false), 1200);
                notify('链接已复制');
            } else {
                fallback();
            }
        } catch {
            fallback();
        }
    };

    const handleSocialShare = (urlTemplate: string) => {
        const photo = currentPhoto;
        if (!photo) return;
        const link = getLink(photo);
        const title = photo.title || '1900.live';
        const text = `看看这张漂亮的照片：${title}`;
        const url = urlTemplate
            .replace('{url}', encodeURIComponent(link))
            .replace('{title}', encodeURIComponent(title))
            .replace('{text}', encodeURIComponent(text));
        const opened = window.open(url, '_blank', 'noopener,noreferrer,width=600,height=600');
        if (!opened) notify('已尝试打开分享窗口，若被拦截请使用复制链接');
    };

    shareBtn.addEventListener('click', () => void handleShare(), { signal });
    downloadBtn.addEventListener('click', () => void handleDownload(), { signal });
    twitterBtn.addEventListener('click', () => handleSocialShare('https://twitter.com/intent/tweet?url={url}&text={text}'), { signal });
    telegramBtn.addEventListener('click', () => handleSocialShare('https://t.me/share/url?url={url}&text={text}'), { signal });
    weiboBtn.addEventListener('click', () => handleSocialShare('https://service.weibo.com/share/share.php?url={url}&title={text}'), { signal });
    linkCopyBtn.addEventListener('click', () => void handleCopy(), { signal });
    closeBtn.addEventListener('click', () => close());
    veil.addEventListener('click', () => close());

    const open = (photo: PhotoItem) => {
        token += 1;
        const mine = token;
        releaseAsset();
        currentPhoto = photo;
        isSheetOpen = true;
        sheet.classList.remove('is-ready');
        previewWrap.classList.remove('is-ready');
        setState('正在生成预览…');
        setBusy(false);
        syncStyleButtons();
        window.clearTimeout(copyResetTimer);
        setCopyState(false);
        const link = getLink(photo);
        linkText.textContent = link;
        linkText.title = link;
        const canShare = supportsFileShare();
        shareBtn.hidden = !canShare;
        downloadBtn.classList.toggle('is-primary', !canShare);
        root.hidden = false;
        // 触发进入动画（class 由 CSS 过渡）
        requestAnimationFrameSafe(() => {
            if (mine === token) root.classList.add('is-open');
        });
        sheet.focus?.({ preventScroll: true });

        const targetPhoto = photo;
        void Promise.all([loadShareFont(), loadShareImage(photo)])
            .then(([, loaded]) => {
                if (mine !== token || !isSheetOpen) {
                    loaded.cleanup();
                    return;
                }
                asset = loaded;
                renderInput = {
                    photo: targetPhoto,
                    albumTitle: getAlbumTitle(targetPhoto) || '1900.live',
                    image: loaded.image,
                    imageWidth: loaded.width,
                    imageHeight: loaded.height
                };
                drawThumbnails();
                drawPreview();
            })
            .catch(() => {
                if (mine !== token || !isSheetOpen) return;
                setState('分享图生成失败，请重试');
            });
    };

    const close = () => {
        if (!isSheetOpen) return;
        isSheetOpen = false;
        token += 1;
        window.clearTimeout(copyResetTimer);
        setCopyState(false);
        root.classList.remove('is-open');
        root.hidden = true;
        previewWrap.classList.remove('is-ready');
        releaseAsset();
        if (busy) setBusy(false);
    };

    const destroy = () => {
        close();
        root.remove();
    };

    // 样式按钮的缩略画布在各样式比例不同，交给 CSS 限制高度
    previewWrap.classList.add('is-loading');
    shareBtn.hidden = true;

    return {
        open,
        close,
        destroy,
        isOpen: () => isSheetOpen
    };
}

function requestAnimationFrameSafe(callback: () => void): void {
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => callback());
    } else {
        window.setTimeout(callback, 0);
    }
}
