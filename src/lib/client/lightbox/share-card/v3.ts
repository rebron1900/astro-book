/** V3 杂志画报：纸色渐变与年份行、衬线标题/说明、四格参数栏。 */
import type { ShareCardRenderInput } from './types';
import { shareCameraModel, shareDateLabel } from './meta';
import { SANS, SERIF, BRAND, ORANGE, drawText, measureWith, wrapForCanvas, ellipsizeCanvas, fitBox, drawPhotoFrame, drawBrand, drawTagRow } from './canvas';

export function drawV3(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = 630;

    ctx.fillStyle = '#f1ece3';
    ctx.fillRect(0, 0, W, H);
    const paper = ctx.createLinearGradient(0, 0, 0, H);
    paper.addColorStop(0, '#f4f0e8');
    paper.addColorStop(1, '#ece6db');
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(144, 50, 0, 144, 50, 680);
    glow.addColorStop(0, 'rgba(255,255,255,.75)');
    glow.addColorStop(0.46, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    const colX = 64;
    const colTop = 56;
    const colW = 500;
    const colBottom = 574;

    // 头部：品牌 + PHOTO JOURNAL
    const headerCenter = colTop + 16;
    const brandEnd = drawBrand(ctx, colX, headerCenter, { color: '#24211d', liveOpacity: 1, size: 26, dotHalo: false }, k);
    ctx.save();
    ctx.fillStyle = '#b9b1a3';
    ctx.fillRect(brandEnd + 14, headerCenter, 34, 1);
    ctx.restore();
    drawText(ctx, 'PHOTO JOURNAL', brandEnd + 14 + 34 + 14, headerCenter, {
        font: `600 11px ${SANS}`,
        color: '#8b8478',
        baseline: 'middle',
        letterSpacing: 3.3,
        k
    });

    // 年份行
    const yearRowTop = colTop + 31 + 36;
    const yearRowCenter = yearRowTop + 23;
    const date = shareDateLabel(photo);
    const [yyyy, rest] = date ? date.split('.') : ['', ''];
    const restText = [rest, albumTitle].filter(Boolean).join(' · ');
    const yearText = yyyy || '—';
    const yearFont = `400 38px ${BRAND}`;
    drawText(ctx, yearText, colX, yearRowCenter, {
        font: yearFont,
        color: ORANGE,
        baseline: 'middle',
        letterSpacing: 0.8,
        k
    });
    const yearEnd = colX + measureWith(ctx, yearFont, 0.8, yearText);
    ctx.save();
    ctx.fillStyle = '#c9c1b4';
    ctx.fillRect(yearEnd + 14, yearRowCenter - 2, 28, 1);
    ctx.restore();
    drawText(ctx, restText, yearEnd + 14 + 28 + 14, yearRowCenter, {
        font: `500 16px ${SANS}`,
        color: '#8b8478',
        baseline: 'middle',
        letterSpacing: 3.2,
        maxWidth: 300,
        k
    });

    // 标题（衬线）
    const title = photo.title || '未命名照片';
    const titleSize = title.length > 6 ? 44 : 52;
    const titleFont = `900 ${titleSize}px ${SERIF}`;
    const titleLH = titleSize * 1.28;
    let cursor = yearRowTop + 46 + 20;
    for (const line of wrapForCanvas(ctx, title, titleFont, 0, colW, 3)) {
        drawText(ctx, line, colX, cursor + titleLH / 2, {
            font: titleFont,
            color: '#24211d',
            baseline: 'middle',
            k
        });
        cursor += titleLH;
    }

    // 说明（衬线）
    if (photo.caption) {
        cursor += 18;
        const capFont = `400 17px ${SERIF}`;
        const capLH = 17 * 1.82;
        for (const line of wrapForCanvas(ctx, photo.caption, capFont, 0, 440, 2)) {
            drawText(ctx, line, colX, cursor + capLH / 2, {
                font: capFont,
                color: '#5f594f',
                baseline: 'middle',
                k
            });
            cursor += capLH;
        }
    }

    // 标签
    if (photo.tags && photo.tags.length) {
        cursor += 14;
        const tagH = 24;
        drawTagRow(
            ctx,
            {
                x: colX,
                y: cursor,
                maxWidth: colW,
                tags: photo.tags,
                fontSize: 13,
                padX: 12,
                height: tagH,
                gap: 6,
                background: 'rgba(36,33,29,.06)',
                color: '#5f594f'
            },
            k
        );
    }

    // 底部四格参数
    const cellH = 36;
    const rowGap = 10;
    const row2Top = colBottom - cellH;
    const row1Top = row2Top - rowGap - cellH;
    const dividerY = row1Top - 16;

    ctx.save();
    ctx.fillStyle = '#d6cec0';
    ctx.fillRect(colX, dividerY, colW, 1);
    ctx.restore();

    const exif = photo.exif || {};
    const camera = shareCameraModel(photo) || '1900.live';
    const exposure = [exif.exposureTime, exif.iso ? `ISO ${exif.iso}` : ''].filter(Boolean).join(' · ') || '—';
    const lens = [exif.focalLength, exif.fNumber ? `f/${exif.fNumber}` : ''].filter(Boolean).join(' · ') || '—';
    const cells: Array<[string, string, number, number]> = [
        ['CAMERA', camera, colX, row1Top],
        ['EXPOSURE', exposure, colX + 262, row1Top],
        ['LENS', lens, colX, row2Top],
        ['DATE', date || '—', colX + 262, row2Top]
    ];
    for (const [label, value, x, top] of cells) {
        drawText(ctx, label, x, top + 6, {
            font: `600 10px ${SANS}`,
            color: '#9a9285',
            baseline: 'middle',
            letterSpacing: 2.4,
            k
        });
        drawText(ctx, ellipsizeCanvas(ctx, value, `500 15px ${SANS}`, 0.6, 238), x, top + 25.5, {
            font: `500 15px ${SANS}`,
            color: '#2f2b25',
            baseline: 'middle',
            letterSpacing: 0.6,
            k
        });
    }

    // 右侧照片：500×534 区域内按比例居中
    const box = fitBox(input.imageWidth, input.imageHeight, 500, 534);
    const left = 640 + (500 - box.w) / 2;
    const top = 48 + (534 - box.h) / 2;
    drawPhotoFrame(
        ctx,
        input,
        left,
        top,
        box.w,
        box.h,
        {
            radius: 4,
            fill: '#f1ece3',
            shadows: [{ color: 'rgba(60,45,25,.28)', blur: 60, offsetY: 26 }],
            filter: 'saturate(.94) contrast(1.02)'
        },
        k
    );
}
