#!/usr/bin/env node
/**
 * 构建产物回归断言：blog-* 短代码与 Ghost kg-* 卡片
 *
 * 用法：node scripts/check-blog-blocks.mjs [distDir]
 *
 * 断言（任一不满足退出 1）：
 *  - 空 blog-gallery 壳（<figure class="blog-gallery" …></figure>）= 0
 *  - 空 blog-bookmark 壳（href="#" 且标题 #）= 0
 *  - iframe src 里的 &amp;amp;（双重转义）= 0
 *  - 宽图标记 <!-- wide --> 残留 = 0，且存在 kg-width-wide figure
 *  - 折叠 callout 输出 details/summary
 * 另外统计全站 src/href 属性里的 &amp;amp; 作为参考（不单独判失败，正文代码块可能合法包含）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.argv[2] || 'dist');

function listHtml(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) out.push(...listHtml(full));
        else if (name.endsWith('.html')) out.push(full);
    }
    return out;
}

if (!existsSync(distDir)) {
    console.error(`[check-blog-blocks] 找不到构建产物：${distDir}`);
    process.exit(1);
}

const files = listHtml(distDir);
const stats = {
    files: files.length,
    emptyGallery: 0,
    emptyBookmark: 0,
    iframeDoubleEscaped: 0,
    attributeDoubleEscaped: 0,
    wideMarker: 0,
    wideFigures: 0,
    calloutDetails: 0,
    calloutDetailsWithoutSummary: 0
};
const samples = [];

for (const file of files) {
    const html = readFileSync(file, 'utf8');
    const rel = path.relative(distDir, file);

    const emptyGallery = html.match(/<figure class="blog-gallery" data-shortcode="gallery"><\/figure>/g) || [];
    if (emptyGallery.length) {
        stats.emptyGallery += emptyGallery.length;
        if (samples.length < 5) samples.push({ file: rel, kind: 'empty-gallery' });
    }

    const emptyBookmark = html.match(/<a class="blog-bookmark"[^>]*href="#">\s*<div class="blog-bookmark-body">\s*<div class="blog-bookmark-title">#<\/div>/g) || [];
    if (emptyBookmark.length) {
        stats.emptyBookmark += emptyBookmark.length;
        if (samples.length < 5) samples.push({ file: rel, kind: 'empty-bookmark' });
    }

    const iframeDouble = html.match(/<iframe[^>]*src="[^"]*&amp;amp;[^"]*"/g) || [];
    if (iframeDouble.length) {
        stats.iframeDoubleEscaped += iframeDouble.length;
        if (samples.length < 8) samples.push({ file: rel, kind: 'iframe-double', snippet: iframeDouble[0].slice(0, 160) });
    }

    stats.attributeDoubleEscaped += (html.match(/\s(?:src|href)="[^"]*&amp;amp;[^"]*"/g) || []).length;
    stats.wideMarker += (html.match(/<!-- wide -->/g) || []).length;
    stats.wideFigures += (html.match(/<figure class="kg-card kg-image-card kg-width-wide">/g) || []).length;

    for (const match of html.matchAll(/<details class="callout[^"]*"[^>]*>/g)) {
        stats.calloutDetails += 1;
        // 只匹配开始标签，再用固定窗口看紧邻的 summary，避免正则跨到下一个 details 而漏计
        const window = html.slice(match.index, match.index + 600);
        if (!/<summary class="callout-title">/.test(window)) stats.calloutDetailsWithoutSummary += 1;
    }
}

const failures = [];
if (stats.emptyGallery !== 0) failures.push(`空 blog-gallery：${stats.emptyGallery}`);
if (stats.emptyBookmark !== 0) failures.push(`空 blog-bookmark：${stats.emptyBookmark}`);
if (stats.iframeDoubleEscaped !== 0) failures.push(`iframe src 双重转义 &amp;amp;：${stats.iframeDoubleEscaped}`);
if (stats.wideMarker !== 0) failures.push(`宽图注释残留：${stats.wideMarker}`);
if (stats.wideFigures === 0) failures.push('没有生成 kg-width-wide 宽图');
if (stats.calloutDetailsWithoutSummary !== 0) failures.push(`details callout 缺 summary：${stats.calloutDetailsWithoutSummary}`);

console.log(JSON.stringify({ distDir: path.relative(process.cwd(), distDir) || '.', ...stats }, null, 2));
if (samples.length) console.log('samples:', JSON.stringify(samples, null, 2));
if (failures.length) {
    console.error(`\n[check-blog-blocks] 失败：\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
}
console.log('[check-blog-blocks] 通过');
