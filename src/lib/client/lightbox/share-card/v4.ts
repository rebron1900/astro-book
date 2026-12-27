/** V4 全幅沉浸：画布高度随照片比例伸缩，全幅铺满 + 顶部品牌标签 + 底部胶囊信息。 */
import type { ShareCardRenderInput } from './types';
import { shareDateLabel, shareFullExifParts, shareCardDimensions } from './meta';
import { SANS, pathRoundRect, drawCover, drawText, measureWith, wrapForCanvas, ellipsizeCanvas, drawBrand, chipWidth, drawChip } from './canvas';

export function drawV4(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = shareCardDimensions('v4', input.imageWidth, input.imageHeight).height;
    const compact = H < 520;
    const padX = compact ? 40 : 60;
    const topPad = compact ? 24 : 48;
    const bottomPad = compact ? 24 : 46;
    const centerY = topPad + 15;

    ctx.fillStyle = '#0d0d0f';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    drawCover(ctx, input.image, input.imageWidth, input.imageHeight, 0, 0, W, H);
    ctx.restore();

    const shade = ctx.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, 'rgba(0,0,0,.42)');
    shade.addColorStop(0.26, 'rgba(0,0,0,0)');
    shade.addColorStop(0.44, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,.72)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);

    // 顶部左：品牌 + PHOTOS / 相册
    const brandEnd = drawBrand(ctx, padX, centerY, { color: '#ffffff', liveOpacity: 0.65, size: 26, dotHalo: true }, k);
    const labelText = `PHOTOS / ${albumTitle}`;
    const labelSize = compact ? 11 : 12;
    const labelFont = `600 ${labelSize}px ${SANS}`;
    const labelX = brandEnd + (compact ? 16 : 26);
    drawText(ctx, labelText, labelX, centerY + 1, {
        font: labelFont,
        color: 'rgba(255,255,255,.78)',
        baseline: 'middle',
        letterSpacing: labelSize * 0.26,
        maxWidth: 320,
        shadow: { color: 'rgba(0,0,0,.4)', blur: 12, offsetY: 2 },
        k
    });
    const labelW = measureWith(ctx, labelFont, labelSize * 0.26, labelText);

    // 顶部右：标签
    if (photo.tags && photo.tags.length) {
        const tagFontSize = compact ? 12 : 15;
        const tagH = compact ? 27 : 31;
        const tagPadX = compact ? 10 : 14;
        const rightX = W - padX;
        const available = Math.max(0, rightX - (labelX + labelW) - 24);
        const chosen: Array<{ text: string; width: number }> = [];
        let used = 0;
        for (const tag of photo.tags.slice(0, 3)) {
            const width = chipWidth(ctx, tag, tagFontSize, tagPadX, 0);
            if (used > 0 && used + width + 8 > available) break;
            chosen.push({ text: tag, width });
            used += width + 8;
        }
        let tagX = rightX - (used > 0 ? used - 8 : 0);
        for (const item of chosen) {
            drawChip(
                ctx,
                item.text,
                {
                    x: tagX,
                    y: topPad,
                    height: tagH,
                    fontSize: tagFontSize,
                    padX: tagPadX,
                    background: 'rgba(255,255,255,.14)',
                    color: '#ffffff',
                    border: 'rgba(255,255,255,.22)'
                },
                k
            );
            tagX += item.width + 8;
        }
    }

    // 底部信息行
    const rowH = compact ? 27 : 38;
    const rowTop = H - bottomPad - rowH;
    const rowCenter = rowTop + rowH / 2;
    const date = shareDateLabel(photo);
    let cursorX = padX;
    if (date) {
        const dateFontSize = compact ? 14 : 17;
        const dateFont = `500 ${dateFontSize}px ${SANS}`;
        const dateLetter = 0.6;
        const dateW = measureWith(ctx, dateFont, dateLetter, date) + (compact ? 20 : 32);
        ctx.save();
        pathRoundRect(ctx, cursorX, rowTop, dateW, rowH, rowH / 2);
        ctx.fillStyle = 'rgba(0,0,0,.34)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.16)';
        ctx.lineWidth = 1;
        pathRoundRect(ctx, cursorX + 0.5, rowTop + 0.5, dateW - 1, rowH - 1, (rowH - 1) / 2);
        ctx.stroke();
        ctx.restore();
        drawText(ctx, date, cursorX + dateW / 2, rowCenter, {
            font: dateFont,
            color: 'rgba(255,255,255,.86)',
            align: 'center',
            baseline: 'middle',
            letterSpacing: dateLetter,
            k
        });
        cursorX += dateW + (compact ? 12 : 18);
    }

    const linkText = '1900.live/photos';
    const linkSize = compact ? 12 : 14;
    const linkFont = `500 ${linkSize}px ${SANS}`;
    const linkLetter = 1.9;
    const linkW = measureWith(ctx, linkFont, linkLetter, linkText);
    drawText(ctx, linkText, W - padX, rowCenter, {
        font: linkFont,
        color: 'rgba(255,255,255,.62)',
        align: 'right',
        baseline: 'middle',
        letterSpacing: linkLetter,
        k
    });

    const exifParts = shareFullExifParts(photo);
    const exifX = cursorX;
    const exifMax = Math.max(0, W - padX - linkW - 18 - exifX);
    if (exifParts.length) {
        const exifSize = compact ? 14 : 17;
        const exifFont = `500 ${exifSize}px ${SANS}`;
        const exifLetter = 0.6;
        // 用 &nbsp;·&nbsp; 的分段宽度拼一行，超宽则整体省略
        const separator = '  ·  ';
        const exifText = exifParts.join(separator);
        drawText(ctx, ellipsizeCanvas(ctx, exifText, exifFont, exifLetter, exifMax), exifX, rowCenter, {
            font: exifFont,
            color: 'rgba(255,255,255,.86)',
            baseline: 'middle',
            letterSpacing: exifLetter,
            shadow: { color: 'rgba(0,0,0,.5)', blur: 14, offsetY: 2 },
            k
        });
    } else {
        drawText(ctx, '无 EXIF', exifX, rowCenter, {
            font: `500 ${compact ? 13 : 15}px ${SANS}`,
            color: 'rgba(255,255,255,.6)',
            baseline: 'middle',
            letterSpacing: 1,
            k
        });
    }

    // 底部往上排版：标题、说明
    const title = photo.title || '未命名照片';
    const titleSize = compact ? 34 : title.length > 7 ? 50 : 58;
    const titleFont = `800 ${titleSize}px ${SANS}`;
    const titleLH = titleSize * 1.15;
    const titleLines = wrapForCanvas(ctx, title, titleFont, 0.5, W - padX * 2, 2);
    const titleHeight = titleLines.length * titleLH;

    const capFontSize = compact ? 15 : 19;
    const capFont = `400 ${capFontSize}px ${SANS}`;
    const capLH = capFontSize * 1.6;
    const capLines = photo.caption ? wrapForCanvas(ctx, photo.caption, capFont, 0, 760, compact ? 1 : 2) : [];
    const capHeight = capLines.length * capLH;

    const capBottom = rowTop - (compact ? 10 : 22);
    const capTop = capBottom - capHeight;
    for (let i = 0; i < capLines.length; i += 1) {
        drawText(ctx, capLines[i], padX, capTop + capLH * (i + 0.5), {
            font: capFont,
            color: 'rgba(255,255,255,.82)',
            baseline: 'middle',
            shadow: { color: 'rgba(0,0,0,.45)', blur: 16, offsetY: 2 },
            k
        });
    }

    const titleBottom = (capLines.length ? capTop : capBottom) - (compact ? 6 : 12);
    const titleTop = titleBottom - titleHeight;
    for (let i = 0; i < titleLines.length; i += 1) {
        drawText(ctx, titleLines[i], padX, titleTop + titleLH * (i + 0.5), {
            font: titleFont,
            color: '#ffffff',
            baseline: 'middle',
            letterSpacing: 0.5,
            shadow: { color: 'rgba(0,0,0,.45)', blur: 30, offsetY: 4 },
            k
        });
    }
}
