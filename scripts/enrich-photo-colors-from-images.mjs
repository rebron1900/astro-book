#!/usr/bin/env node
/**
 * 从真实图片（缩略图/原图）计算每张照片的主色，写回 src/data/photos.json。
 *
 * 与 apply-photo-colors.mjs 的关系：
 * - 本脚本需要网络与 sharp，只在需要「真实主色」时手工跑一次（18 张约十几秒）；
 * - 日常同步走 ThumbHash 平均色兜底（scripts/lib/photos-color.mjs），已有主色的照片不会被覆盖。
 *
 * 用法：
 *   node scripts/enrich-photo-colors-from-images.mjs            # 补缺失的主色
 *   node scripts/enrich-photo-colors-from-images.mjs --force    # 全部重算
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { rgbToHsl, toHex } from './lib/photos-color.mjs';

/** sharp 是可选的重型依赖，按需加载，未安装时给出可操作的中文提示。 */
let sharp;
try {
    ({ default: sharp } = await import('sharp'));
} catch {
    console.error('[photo-colors] 未安装 sharp，无法从真实图片取色。');
    console.error('[photo-colors] 请先安装：npm install --no-save sharp（或 yarn add -D sharp），然后重跑本脚本。');
    console.error('[photo-colors] 仅需 ThumbHash 平均色时，请用 node scripts/apply-photo-colors.mjs。');
    process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'src', 'data', 'photos.json');
const force = process.argv.includes('--force');

/** 把图片缩到 56px 见方，按「饱和度 × 中间亮度」给色相桶加权，取权重最高的桶均值。 */
async function dominantColor(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const { data, info } = await sharp(buffer)
        .resize(56, 56, { fit: 'inside', withoutEnlargement: true })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    const buckets = new Map();
    let totalWeight = 0;
    for (let i = 0; i < data.length; i += info.channels) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const hsl = rgbToHsl(r / 255, g / 255, b / 255);
        // 过暗/过亮与灰阶不参与主色投票，但保留极小权重，避免整张图都是灰时算不出颜色。
        const weight = 0.02 + Math.pow(hsl.sat, 1.2) * (0.3 + Math.min(hsl.light, 1 - hsl.light));
        const key = hsl.sat < 0.08 ? 'neutral' : String(Math.floor(hsl.hue / 15));
        const bucket = buckets.get(key) || { weight: 0, r: 0, g: 0, b: 0 };
        bucket.weight += weight;
        bucket.r += r * weight;
        bucket.g += g * weight;
        bucket.b += b * weight;
        buckets.set(key, bucket);
        totalWeight += weight;
    }

    let best = null;
    let bestWeight = -1;
    for (const [key, bucket] of buckets) {
        // 灰阶桶只作为兜底，不让它压过有明确色相的区域。
        const score = key === 'neutral' ? bucket.weight * 0.35 : bucket.weight;
        if (score > bestWeight) {
            bestWeight = score;
            best = bucket;
        }
    }
    if (!best || best.weight === 0 || totalWeight === 0) return null;
    const r = best.r / best.weight / 255;
    const g = best.g / best.weight / 255;
    const b = best.b / best.weight / 255;
    const hsl = rgbToHsl(r, g, b);
    return { dominantColor: toHex(r, g, b), ...hsl };
}

const manifest = JSON.parse(readFileSync(FILE, 'utf8'));
let updated = 0;
for (const photo of manifest.photos) {
    const hasColor = typeof photo.dominantColor === 'string' && Number.isFinite(photo.hue);
    if (hasColor && !force) continue;
    const source = photo.thumbUrl || photo.originalUrl;
    try {
        const color = await dominantColor(source);
        if (!color) throw new Error('没有可用的像素');
        Object.assign(photo, color);
        updated += 1;
        console.log(`[photo-colors] ${photo.id} → ${color.dominantColor} (h ${color.hue} s ${color.sat} l ${color.light})`);
    } catch (error) {
        console.warn(`[photo-colors] ${photo.id} 取色失败，保留原值：${error.message}`);
    }
}

writeFileSync(FILE, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`[photo-colors] 完成：更新 ${updated} 张 / 共 ${manifest.photos.length} 张`);
