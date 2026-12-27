import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoItem } from '../../src/lib/photos/types';
import { renderShareCard } from '../../src/lib/client/lightbox/share-card';
import { drawV1 } from '../../src/lib/client/lightbox/share-card/v1';
import { drawV2 } from '../../src/lib/client/lightbox/share-card/v2';
import { drawV3 } from '../../src/lib/client/lightbox/share-card/v3';
import { drawV4 } from '../../src/lib/client/lightbox/share-card/v4';
import type { ShareCardRenderInput } from '../../src/lib/client/lightbox/share-card/types';

type MockGradient = { addColorStop: ReturnType<typeof vi.fn> };

function createMockCtx() {
    const fonts: string[] = [];
    const texts: string[] = [];
    const fills: string[] = [];
    const drawImageCalls: unknown[][] = [];
    const gradientCount = { linear: 0, radial: 0 };
    const methods = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arcTo: vi.fn(),
        arc: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        clearRect: vi.fn(),
        setTransform: vi.fn()
    };
    const state = {
        font: '',
        fillStyle: '' as string,
        strokeStyle: '',
        lineWidth: 1,
        shadowColor: '',
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        globalAlpha: 1,
        textAlign: 'left' as CanvasTextAlign,
        textBaseline: 'middle' as CanvasTextBaseline,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        filter: 'none',
        letterSpacing: '0px'
    };
    const ctx = {
        ...state,
        ...methods,
        get font() {
            return state.font;
        },
        set font(v: string) {
            state.font = v;
            fonts.push(v);
        },
        get fillStyle() {
            return state.fillStyle;
        },
        set fillStyle(v: string | MockGradient) {
            state.fillStyle = typeof v === 'string' ? v : '[gradient]';
            fills.push(state.fillStyle);
        },
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        fillText: vi.fn((text: string) => {
            texts.push(text);
        }),
        drawImage: vi.fn((...args: unknown[]) => {
            drawImageCalls.push(args);
        }),
        measureText: (text: string) => ({ width: Array.from(text).length * 12 }),
        createLinearGradient: () => {
            gradientCount.linear += 1;
            const g: MockGradient = { addColorStop: vi.fn() };
            return g;
        },
        createRadialGradient: () => {
            gradientCount.radial += 1;
            const g: MockGradient = { addColorStop: vi.fn() };
            return g;
        }
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, fonts, texts, fills, drawImageCalls, gradientCount, methods };
}

type MockCtxBundle = ReturnType<typeof createMockCtx>;

const photo = (patch: Partial<PhotoItem> = {}): PhotoItem =>
    ({
        id: 'ph_share',
        albumIds: [],
        albumSlugs: ['leiduomanying'],
        width: 3000,
        height: 2000,
        title: '雪山晨光',
        caption: '日照金山下的雪线',
        tags: ['川西', '雪山', '日出', '冬季'],
        dateTaken: '2025-05-03T10:35:00.000Z',
        originalUrl: 'https://photos.test/orig.jpg',
        thumbUrl: 'https://photos.test/thumb.webp',
        exif: { make: 'Xiaomi', model: '2203121C', exposureTime: '1/120s', focalLength: '22mm', fNumber: 1.4, iso: 50 },
        ...patch
    }) as PhotoItem;

const input = (patch: Partial<ShareCardRenderInput> = {}): ShareCardRenderInput => ({
    photo: photo(),
    albumTitle: '勒多曼因',
    image: {} as CanvasImageSource,
    imageWidth: 3000,
    imageHeight: 2000,
    ...patch
});

describe('分享卡 V1–V4 模板绘制分支与导出尺寸', () => {
    let canvas: HTMLCanvasElement;
    let bundles: MockCtxBundle[];
    let createElementSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        bundles = [];
        const main = createMockCtx();
        bundles.push(main);
        canvas = {
            width: 0,
            height: 0,
            getContext: () => main.ctx,
            toDataURL: () => (main.drawImageCalls.length > 0 ? 'data:image/png;base64,cG5n' : 'data:,')
        } as unknown as HTMLCanvasElement;

        vi.stubGlobal('document', {
            createElement: (tag: string) => {
                if (tag === 'canvas') {
                    const off = createMockCtx();
                    bundles.push(off);
                    return {
                        width: 0,
                        height: 0,
                        getContext: () => off.ctx
                    } as unknown as HTMLCanvasElement;
                }
                return {};
            }
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        createElementSpy?.mockRestore?.();
    });

    it('V1 极简白底：固定 1200×630×2、白底矩形、两行参数与日期/标签绘制', () => {
        const b = bundles[0];
        renderShareCard(canvas, 'v1', input(), { scale: 2 });
        expect(canvas.width).toBe(2400);
        expect(canvas.height).toBe(1260);
        expect(b.fills[0]).toBe('#faf9f7');
        expect(b.texts).toContain('Xiaomi 12S Ultra · 22mm · f/1.4');
        expect(b.texts).toContain('1/120s · ISO 50');
        expect(b.texts).toContain('2025.05.03');
        expect(b.texts.some((t) => t.includes('PHOTO / 勒多曼因'))).toBe(true);
        expect(b.drawImageCalls.length).toBeGreaterThan(0);
        expect(canvas.toDataURL().startsWith('data:image/png')).toBe(true);

        // 直接调用 v1.ts 模块导出与入口一致
        const direct = createMockCtx();
        drawV1(direct.ctx, input(), 2);
        expect(direct.texts).toEqual(b.texts);
    });

    it('V2 暗调毛玻璃：离屏模糊底图 + 渐变遮罩 + 合并参数与链接胶囊', () => {
        renderShareCard(canvas, 'v2', input(), { scale: 2 });
        expect(canvas.width).toBe(2400);
        expect(canvas.height).toBe(1260);
        // 创建离屏小画布且画模糊背景
        expect(bundles.length).toBeGreaterThan(1);
        expect(bundles[0].gradientCount.linear).toBeGreaterThan(0);
        expect(bundles[0].texts).toContain('1900.live/photos');
        expect(bundles[0].texts.some((t) => t.startsWith('Xiaomi 12S Ultra') && t.includes('1/120s'))).toBe(true);
        const direct = createMockCtx();
        drawV2(direct.ctx, input(), 2);
        expect(direct.texts).toContain('1900.live/photos');
    });

    it('V3 杂志画报：衬线字体、PHOTO JOURNAL 与四格参数标签、年份大字', () => {
        renderShareCard(canvas, 'v3', input(), { scale: 2 });
        expect(canvas.width).toBe(2400);
        expect(canvas.height).toBe(1260);
        expect(bundles[0].texts).toContain('PHOTO JOURNAL');
        expect(bundles[0].texts).toContain('2025');
        for (const label of ['CAMERA', 'EXPOSURE', 'LENS', 'DATE']) {
            expect(bundles[0].texts).toContain(label);
        }
        expect(bundles[0].fonts.some((f) => f.includes('Noto Serif CJK SC'))).toBe(true);
        const direct = createMockCtx();
        drawV3(direct.ctx, input(), 2);
        expect(direct.texts).toContain('CAMERA');
    });

    it('V4 全幅沉浸：高度随照片比例伸缩、全幅铺满 drawImage、EXIF 分段与缺省兜底', () => {
        renderShareCard(canvas, 'v4', input({ imageWidth: 4000, imageHeight: 3000 }), { scale: 2 });
        // 4000×3000 → 高 900，2× 后 2400×1800
        expect(canvas.width).toBe(2400);
        expect(canvas.height).toBe(1800);
        // drawCover 的 drawImage 调用：目标区域参数 (x, y, w, h) 为全幅 (0, 0, 1200, 900)
        const coverCall = bundles[0].drawImageCalls.find((args) => args[5] === 0 && args[6] === 0 && args[7] === 1200 && args[8] === 900);
        expect(coverCall).toBeTruthy();
        expect(bundles[0].texts.some((t) => t.includes('22mm') && t.includes('ISO 50'))).toBe(true);

        // 无 EXIF 分支
        const noExifInput = input({
            photo: photo({ exif: {} }),
            imageWidth: 3000,
            imageHeight: 4000
        });
        const v4Canvas = {
            width: 0,
            height: 0,
            getContext: () => createMockCtx().ctx
        } as unknown as HTMLCanvasElement;
        const direct = createMockCtx();
        drawV4(direct.ctx, noExifInput, 1);
        expect(direct.texts).toContain('无 EXIF');
        expect(noExifInput.imageHeight).toBe(4000);
        renderShareCard(v4Canvas, 'v4', noExifInput, { scale: 1 });
        expect(v4Canvas.height).toBe(1600);
    });
});
