#!/usr/bin/env node
/**
 * 给 src/data/photos.json 的每张照片补主色字段（dominantColor / hue / sat / light）。
 *
 * 幂等：已有合法字段不覆盖；只从 ThumbHash 推平均色，不发起任何网络请求。
 *
 * 用法：
 *   node scripts/apply-photo-colors.mjs           # 写回 src/data/photos.json
 *   node scripts/apply-photo-colors.mjs --check   # 只检查，缺色则退出码 1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { withManifestColors } from './lib/photos-color.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'src', 'data', 'photos.json');

const manifest = JSON.parse(readFileSync(FILE, 'utf8'));
const enriched = withManifestColors(manifest);
const missing = enriched.photos.filter(
    (photo) => !(typeof photo.dominantColor === 'string' && Number.isFinite(photo.hue))
);

if (process.argv.includes('--check')) {
    if (missing.length > 0) {
        console.error(`[photo-colors] ${missing.length} 张照片缺少主色字段（先运行 node scripts/apply-photo-colors.mjs）`);
        process.exit(1);
    }
    console.log(`[photo-colors] OK：${enriched.photos.length} 张照片都有主色字段`);
    process.exit(0);
}

writeFileSync(FILE, JSON.stringify(enriched, null, 2) + '\n', 'utf8');
console.log(`[photo-colors] 已写入 ${enriched.photos.length} 张照片，新增 ${missing.length} 条主色`);
