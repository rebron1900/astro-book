#!/usr/bin/env node
/**
 * 导出 cards-index.json（8 类时间线记录）与 cards-picker-index.json（插件轻量索引），并记录原始 / gzip 体积。
 *
 *   node scripts/build-cards-index.mjs
 *   BLOG_SOURCE=obsidian node scripts/build-cards-index.mjs
 *
 * 产物：cache/cards-index.json、cache/cards-index.json.gz、
 *       cache/cards-picker-index.json、cache/cards-picker-index.json.gz
 * 报告：.blog-migration-out/reports/cards-index-size.json（如迁移目录存在）
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { buildCardsIndex, buildCardsPickerIndex } from './lib/cards-index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'src', 'data');
const readJson = (name) => JSON.parse(readFileSync(path.join(DATA, name), 'utf8'));

const source = String(process.env.BLOG_SOURCE || 'ghost').trim().toLowerCase() === 'obsidian' ? 'obsidian' : 'ghost';
let posts;
if (source === 'obsidian') {
    const obsidianPath = path.join(DATA, 'blog-obsidian.json');
    if (!existsSync(obsidianPath)) throw new Error('BLOG_SOURCE=obsidian 但缺少 src/data/blog-obsidian.json，请先运行 scripts/sync-blog.mjs');
    posts = readJson('blog-obsidian.json').posts || [];
} else {
    posts = readJson('ghost.json').posts || [];
}

const index = buildCardsIndex({
    posts,
    memos: readJson('memos.json'),
    neodb: readJson('neodb.json'),
    activities: readJson('activities.json'),
    reading: readJson('reading.json'),
    emby: readJson('emby.json'),
    health: readJson('health.json'),
    music: readJson('music.json')
});
index.generatedAt = new Date().toISOString();
index.source = source;

const json = JSON.stringify(index);
const gz = gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
const picker = buildCardsPickerIndex(index);
const pickerJson = JSON.stringify(picker);
const pickerGz = gzipSync(Buffer.from(pickerJson, 'utf8'), { level: 9 });
const cacheDir = path.join(ROOT, 'cache');
mkdirSync(cacheDir, { recursive: true });
const outFile = path.join(cacheDir, 'cards-index.json');
const gzFile = path.join(cacheDir, 'cards-index.json.gz');
const pickerFile = path.join(cacheDir, 'cards-picker-index.json');
const pickerGzFile = path.join(cacheDir, 'cards-picker-index.json.gz');
writeFileSync(outFile, json, 'utf8');
writeFileSync(gzFile, gz);
writeFileSync(pickerFile, pickerJson, 'utf8');
writeFileSync(pickerGzFile, pickerGz);

const sizeReport = {
    generatedAt: index.generatedAt,
    source,
    counts: index.counts,
    total: index.count,
    rawBytes: Buffer.byteLength(json, 'utf8'),
    gzipBytes: gz.length,
    output: 'cache/cards-index.json',
    picker: {
        counts: picker.counts,
        total: picker.total,
        rawBytes: Buffer.byteLength(pickerJson, 'utf8'),
        gzipBytes: pickerGz.length,
        output: 'cache/cards-picker-index.json'
    }
};
const reportDir = path.join(ROOT, '.blog-migration-out', 'reports');
if (existsSync(path.dirname(reportDir))) {
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(path.join(reportDir, 'cards-index-size.json'), JSON.stringify(sizeReport, null, 2) + '\n', 'utf8');
}

console.log(
    `[cards-index] source=${source} total=${index.count}（${Object.entries(index.counts)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')}）raw=${(sizeReport.rawBytes / 1024).toFixed(1)}KB gzip=${(sizeReport.gzipBytes / 1024).toFixed(1)}KB`
);
console.log(
    `[cards-index] picker total=${picker.total} raw=${(sizeReport.picker.rawBytes / 1024).toFixed(1)}KB gzip=${(sizeReport.picker.gzipBytes / 1024).toFixed(1)}KB`
);
console.log(`[cards-index] 写入 cache/cards-index.json（${statSync(outFile).size} bytes）与 cache/cards-picker-index.json（${statSync(pickerFile).size} bytes）`);
