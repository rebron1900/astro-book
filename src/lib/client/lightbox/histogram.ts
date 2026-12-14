/**
 * 灯箱信息栏的亮度直方图：直接读缩略图像素，读不到就整段不显示。
 */
import type { PhotoItem } from '../../photos/types';
import { el, thumbDataUrl } from './dom';

const HIST_BINS = 128;
const MAX_SAMPLE = 300;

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

/** 复刻原项目 HistogramChart：RGB + 亮度四通道，screen 混合叠画。 */
export async function drawHistogram(canvas: HTMLCanvasElement, photo: PhotoItem, section: HTMLElement): Promise<void> {
    if (!section.isConnected) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const url = photo.thumbUrl || photo.originalUrl;
    const source = await histogramSource(photo, url);
    if (!source || !section.isConnected) return;

    const ratio = Math.min(1, MAX_SAMPLE / source.naturalWidth, MAX_SAMPLE / source.naturalHeight);
    const width = Math.max(1, Math.floor(source.naturalWidth * ratio));
    const height = Math.max(1, Math.floor(source.naturalHeight * ratio));
    const sample = document.createElement('canvas');
    sample.width = width;
    sample.height = height;
    const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
    if (!sampleCtx) return;
    sampleCtx.drawImage(source, 0, 0, width, height);

    // 只有读像素这一步会因跨域污染抛错，单独包住
    let pixels: Uint8ClampedArray;
    try {
        pixels = sampleCtx.getImageData(0, 0, width, height).data;
    } catch {
        section.remove();
        return;
    }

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
}

/** 生成「直方图」区块；异步绘制，区块先按占位高度插进信息栏。 */
export function histogramSection(photo: PhotoItem, section: HTMLElement): HTMLElement | null {
    const url = photo.thumbUrl || photo.originalUrl;
    if (!url) return null;
    const canvas = el('canvas', 'plb-hist');
    canvas.width = 480;
    canvas.height = 120;
    section.append(canvas);
    void drawHistogram(canvas, photo, section);
    return section;
}
