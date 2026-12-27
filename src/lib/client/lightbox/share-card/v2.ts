/** V2 暗调毛玻璃：离屏模糊氛围底 + 玻璃卡 + 合并参数行与链接胶囊。 */
import type { ShareCardRenderInput } from './types';
import { shareDateLabel, shareMetaLine, shareExpoLine } from './meta';
import { SANS, pathRoundRect, drawText, measureWith, wrapForCanvas, ellipsizeCanvas, fitBox, drawPhotoFrame, drawBrand, drawTagRow, drawBlurredBackdrop } from './canvas';

export function drawV2(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = 630;

    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, W, H);
    drawBlurredBackdrop(ctx, input, W, H, 70, 0.42, 1.25, 120);

    const overlay = ctx.createLinearGradient(0, 0, W, H * 0.6);
    overlay.addColorStop(0, 'rgba(10,10,12,.62)');
    overlay.addColorStop(0.48, 'rgba(10,10,12,.38)');
    overlay.addColorStop(1, 'rgba(10,10,12,.72)');
    ctx.save();
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    const box = fitBox(input.imageWidth, input.imageHeight, 382, 510);
    const left = 60 + (382 - box.w) / 2;
    const top = 60 + (510 - box.h) / 2;
    drawPhotoFrame(
        ctx,
        input,
        left,
        top,
        box.w,
        box.h,
        {
            radius: 24,
            fill: '#1b1c20',
            border: 'rgba(255,255,255,.22)',
            shadows: [{ color: 'rgba(0,0,0,.55)', blur: 70, offsetY: 30 }]
        },
        k
    );

    // 右侧玻璃卡
    const cardX = 482;
    const cardY = 60;
    const cardW = 658;
    const cardH = 510;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 80 * k;
    ctx.shadowOffsetY = 30 * k;
    ctx.fillStyle = 'rgba(22,22,25,.52)';
    pathRoundRect(ctx, cardX, cardY, cardW, cardH, 26);
    ctx.fill();
    ctx.restore();

    ctx.save();
    pathRoundRect(ctx, cardX, cardY, cardW, cardH, 26);
    ctx.clip();
    // 重画一层更亮的背景作毛玻璃底，再叠深色半透明层
    drawBlurredBackdrop(ctx, input, W, H, 30, 0.36, 1.4, 120);
    ctx.fillStyle = 'rgba(22,22,25,.52)';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    const sheen = ctx.createLinearGradient(cardX, cardY, cardX + cardW * 0.75, cardY + cardH * 0.9);
    sheen.addColorStop(0, 'rgba(255,255,255,.10)');
    sheen.addColorStop(0.42, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.14)';
    ctx.lineWidth = 1;
    pathRoundRect(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 25.5);
    ctx.stroke();
    ctx.restore();

    const innerX = 524;
    const innerTop = 98;
    const innerW = 574;
    const innerBottom = 532;

    // 头部
    const headerCenter = innerTop + 16;
    const brandEnd = drawBrand(ctx, innerX, headerCenter, { color: '#ffffff', liveOpacity: 0.55, size: 26, dotHalo: true }, k);
    drawText(ctx, 'PHOTOS', brandEnd + 10, headerCenter + 1, {
        font: `600 11px ${SANS}`,
        color: 'rgba(255,255,255,.6)',
        baseline: 'middle',
        letterSpacing: 3.1,
        k
    });
    const date = shareDateLabel(photo);
    if (date) {
        drawText(ctx, date, innerX + innerW, headerCenter, {
            font: `500 14px ${SANS}`,
            color: 'rgba(255,255,255,.5)',
            align: 'right',
            baseline: 'middle',
            letterSpacing: 0.6,
            k
        });
    }

    // 标题
    const title = photo.title || '未命名照片';
    const titleSize = title.length > 7 ? 42 : 48;
    const titleFont = `800 ${titleSize}px ${SANS}`;
    const titleLH = titleSize * 1.24;
    let cursor = innerTop + 31 + 42;
    for (const line of wrapForCanvas(ctx, title, titleFont, 0, innerW, 3)) {
        drawText(ctx, line, innerX, cursor + titleLH / 2, {
            font: titleFont,
            color: '#ffffff',
            baseline: 'middle',
            k
        });
        cursor += titleLH;
    }

    // 说明
    if (photo.caption) {
        cursor += 14;
        const capFont = `400 18px ${SANS}`;
        const capLH = 18 * 1.66;
        for (const line of wrapForCanvas(ctx, photo.caption, capFont, 0, 560, 2)) {
            drawText(ctx, line, innerX, cursor + capLH / 2, {
                font: capFont,
                color: 'rgba(255,255,255,.72)',
                baseline: 'middle',
                k
            });
            cursor += capLH;
        }
    }

    // 底部
    const row2H = 29;
    const row2Top = innerBottom - row2H;
    const metaCenter = row2Top - 14 - 11;
    const dividerY = metaCenter - 11 - 18;
    const tagH = 31;
    const tagY = dividerY - 20 - tagH;

    drawTagRow(
        ctx,
        {
            x: innerX,
            y: tagY,
            maxWidth: innerW,
            tags: photo.tags || [],
            fontSize: 15,
            padX: 14,
            height: tagH,
            gap: 8,
            background: 'rgba(255,255,255,.10)',
            color: 'rgba(255,255,255,.78)',
            border: 'rgba(255,255,255,.14)'
        },
        k
    );

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    ctx.fillRect(innerX, dividerY, innerW, 1);
    ctx.restore();

    const metaText = [shareMetaLine(photo), shareExpoLine(photo)].filter(Boolean).join(' · ') || '1900.live';
    const metaFont = `500 17px ${SANS}`;
    drawText(ctx, ellipsizeCanvas(ctx, metaText, metaFont, 0.6, innerW), innerX, metaCenter, {
        font: metaFont,
        color: 'rgba(255,255,255,.82)',
        baseline: 'middle',
        letterSpacing: 0.6,
        k
    });

    // 底部行：相册名 + 网址胶囊
    const row2Center = row2Top + row2H / 2;
    drawText(ctx, albumTitle, innerX, row2Center, {
        font: `500 13px ${SANS}`,
        color: 'rgba(255,255,255,.42)',
        baseline: 'middle',
        letterSpacing: 1.6,
        maxWidth: 320,
        k
    });
    const linkText = '1900.live/photos';
    const linkFont = `500 13px ${SANS}`;
    const linkW = measureWith(ctx, linkFont, 0.6, linkText) + 24;
    const pillH = 27;
    const pillX = innerX + innerW - linkW;
    const pillY = row2Center - pillH / 2;
    ctx.save();
    pathRoundRect(ctx, pillX, pillY, linkW, pillH, pillH / 2);
    ctx.fillStyle = 'rgba(255,255,255,.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    ctx.lineWidth = 1;
    pathRoundRect(ctx, pillX + 0.5, pillY + 0.5, linkW - 1, pillH - 1, (pillH - 1) / 2);
    ctx.stroke();
    ctx.restore();
    drawText(ctx, linkText, pillX + linkW / 2, row2Center, {
        font: linkFont,
        color: 'rgba(255,255,255,.68)',
        align: 'center',
        baseline: 'middle',
        letterSpacing: 0.6,
        k
    });
}
