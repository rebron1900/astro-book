/** V1 极简白底：左侧相框 + 右侧标题/说明/标签/两行参数与日期。 */
import type { ShareCardRenderInput } from './types';
import { shareDateLabel, shareMetaLine, shareExpoLine } from './meta';
import { SANS, ORANGE, pathRoundRect, drawText, wrapForCanvas, fitBox, drawPhotoFrame, drawBrand, drawTagRow } from './canvas';

export function drawV1(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = 630;
    const colX = 532;
    const colW = 608;
    const colTop = 62;
    const colBottom = 568;

    ctx.fillStyle = '#faf9f7';
    ctx.fillRect(0, 0, W, H);

    const box = fitBox(input.imageWidth, input.imageHeight, 420, 510);
    const left = 60 + (420 - box.w) / 2;
    const top = 60 + (510 - box.h) / 2;
    drawPhotoFrame(
        ctx,
        input,
        left,
        top,
        box.w,
        box.h,
        {
            radius: 16,
            fill: '#fff',
            shadows: [
                { color: 'rgba(0,0,0,.22)', blur: 60, offsetY: 24 },
                { color: 'rgba(0,0,0,.12)', blur: 14, offsetY: 4 }
            ]
        },
        k
    );

    // 顶部品牌行
    const headerCenter = colTop + 16;
    drawBrand(ctx, colX, headerCenter, { color: '#191817', liveOpacity: 0.45, size: 26, dotHalo: true }, k);
    drawText(ctx, `PHOTO / ${albumTitle}`, colX + colW, headerCenter, {
        font: `600 12px ${SANS}`,
        color: '#9a958d',
        align: 'right',
        baseline: 'middle',
        letterSpacing: 3.1,
        maxWidth: 280,
        k
    });

    // 标题
    const title = photo.title || '未命名照片';
    const titleSize = title.length > 7 ? 42 : 48;
    const titleFont = `800 ${titleSize}px ${SANS}`;
    const titleLH = titleSize * 1.25;
    let cursor = colTop + 31 + 44;
    for (const line of wrapForCanvas(ctx, title, titleFont, 0, colW, 3)) {
        drawText(ctx, line, colX, cursor + titleLH / 2, {
            font: titleFont,
            color: '#191817',
            baseline: 'middle',
            k
        });
        cursor += titleLH;
    }

    // 说明
    if (photo.caption) {
        cursor += 20;
        const capFont = `400 19px ${SANS}`;
        const capLH = 19 * 1.72;
        for (const line of wrapForCanvas(ctx, photo.caption, capFont, 0, 570, 3)) {
            drawText(ctx, line, colX, cursor + capLH / 2, {
                font: capFont,
                color: '#6f6a63',
                baseline: 'middle',
                k
            });
            cursor += capLH;
        }
    }

    // 底部信息区（固定锚定在列底部）
    const bottomRowH = 26 + 7 + 23;
    const bottomRowTop = colBottom - bottomRowH;
    const dividerY = bottomRowTop - 18;
    const tagH = 31;
    const tagY = dividerY - 20 - tagH;

    drawTagRow(
        ctx,
        {
            x: colX,
            y: tagY,
            maxWidth: colW,
            tags: photo.tags || [],
            fontSize: 15,
            padX: 14,
            height: tagH,
            gap: 8,
            background: '#efeae2',
            color: '#6f6a63'
        },
        k
    );

    ctx.save();
    ctx.fillStyle = '#e6e0d6';
    ctx.fillRect(colX, dividerY, colW, 1);
    ctx.restore();

    drawText(ctx, shareMetaLine(photo) || 'Shot on 1900.live', colX, bottomRowTop + 13, {
        font: `600 19px ${SANS}`,
        color: '#3c3935',
        baseline: 'middle',
        letterSpacing: 0.7,
        maxWidth: 390,
        k
    });
    drawText(ctx, shareExpoLine(photo), colX, bottomRowTop + 26 + 7 + 11.5, {
        font: `500 17px ${SANS}`,
        color: '#8d877e',
        baseline: 'middle',
        letterSpacing: 0.6,
        maxWidth: 390,
        k
    });

    // 右下日期与橙色短线
    const date = shareDateLabel(photo);
    ctx.save();
    ctx.fillStyle = ORANGE;
    pathRoundRect(ctx, colX + colW - 80, colBottom - 4, 80, 4, 2);
    ctx.fill();
    ctx.restore();
    if (date) {
        drawText(ctx, date, colX + colW, colBottom - 4 - 14 - 11, {
            font: `600 18px ${SANS}`,
            color: '#8d877e',
            align: 'right',
            baseline: 'middle',
            letterSpacing: 0.7,
            k
        });
    }
}
