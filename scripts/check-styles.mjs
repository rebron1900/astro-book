#!/usr/bin/env node
/**
 * 样式工程门禁（纯 Node + 仓库既有 devDependency `sass`，零新增运行时依赖）。
 *
 * 用法：
 *   node scripts/check-styles.mjs            # 全部检查（含 dist/_astro CSS 体积预算，需先跑过 astro build）
 *   node scripts/check-styles.mjs --no-dist  # 只做源码与 Sass 编译检查（跳过产物体积预算）
 *
 * 检查项：
 *  1. 全量样式入口 Sass 编译通过且 0 警告（含 0 弃用警告）。
 *  2. 禁止新增 Sass `@import`：除 _vendor-tippy.scss 中 3 行第三方纯 CSS 白名单外必须归零。
 *  3. `!important` 治理：非豁免 SCSS 中每处代码级 `!important` 必须带行内「原因：...」块注释，
 *     且非豁免总数不得超过 Batch 3 治理后基线 124（只减不增）。
 *  4. 单文件行数预算：非豁免 SCSS 不超过 600 行（plugins/ 下历史/第三方文件与 _christmas.scss 豁免）。
 *  5. CSS 体积预算：BaseLayout 与关键页面 chunk 及 `dist/_astro/*.css` 总体积不得超过基线 +5%。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sass from 'sass';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STYLES_DIR = path.join(ROOT, 'src', 'styles');
const DIST_CSS_DIR = path.join(ROOT, 'dist', '_astro');
const skipDist = process.argv.includes('--no-dist');

const errors = [];
const fail = (msg) => errors.push(msg);

/** 返回每一行的「代码掩码」：块注释、行注释、字符串内容替换为空格，长度与原行一致。 */
function codeMasksOf(lines) {
    let inBlock = false;
    return lines.map((line) => {
        const out = line.split('');
        let inStr = '';
        for (let i = 0; i < line.length; i++) {
            if (inBlock) {
                out[i] = ' ';
                if (line[i] === '*' && line[i + 1] === '/') { out[i + 1] = ' '; i++; inBlock = false; }
                continue;
            }
            if (inStr) {
                if (line[i] === '\\') { out[i] = ' '; if (i + 1 < line.length) { out[i + 1] = ' '; i++; } continue; }
                out[i] = line[i] === inStr ? line[i] : ' ';
                if (line[i] === inStr) inStr = '';
                else out[i] = ' ';
                continue;
            }
            if (line[i] === "'" || line[i] === '"') { inStr = line[i]; out[i] = ' '; continue; }
            if (line[i] === '/' && line[i + 1] === '*') { inBlock = true; out[i] = ' '; out[i + 1] = ' '; i++; continue; }
            if (line[i] === '/' && line[i + 1] === '/') { for (let k = i; k < line.length; k++) out[k] = ' '; break; }
        }
        return out.join('');
    });
}

function walkFiles(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walkFiles(p, out);
        else out.push(p);
    }
    return out;
}

const relOf = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');
const allStyleFiles = walkFiles(STYLES_DIR).filter((f) => /\.(scss|css)$/.test(f)).sort();
const allScss = allStyleFiles.filter((f) => f.endsWith('.scss'));

// 豁免范围与 .stylelintrc.cjs 对齐：plugins/（第三方、_map 禁动区、_vendor-tippy 白名单）与 _christmas.scss
const isGovernanceExempt = (rel) => rel.startsWith('src/styles/plugins/') || rel === 'src/styles/seasonal/_christmas.scss';

// 1. Sass 编译 0 警告
const entries = [
    'src/styles/book.scss',
    'src/styles/seasonal/_index.scss',
    ...fs.readdirSync(path.join(STYLES_DIR, 'pages')).filter((n) => n.endsWith('.scss') && !n.startsWith('_')).map((n) => `src/styles/pages/${n}`),
    ...fs.readdirSync(path.join(STYLES_DIR, 'blocks')).filter((n) => n.endsWith('.scss') && !n.startsWith('_')).map((n) => `src/styles/blocks/${n}`)
].sort();

let sassWarningsTotal = 0;
for (const rel of entries) {
    const warnings = [];
    try {
        sass.compile(path.join(ROOT, rel), {
            style: 'expanded',
            quietDeps: true,
            logger: { warn: (msg, opts) => warnings.push(`${rel}: ${msg.split('\n')[0]} (${opts.span ? 'line ' + (opts.span.start.line + 1) : 'unknown'})`) }
        });
    } catch (e) {
        fail(`Sass 编译失败 ${rel}：${String(e.message || e).split('\n')[0]}`);
    }
    for (const w of warnings) fail(`Sass 警告（含弃用警告）${w}`);
    sassWarningsTotal += warnings.length;
}
console.log(`[check-styles] Sass 入口编译 ${entries.length} 个，警告 ${sassWarningsTotal} 个`);

// 2. @import 白名单 + 3. !important 注释与数量上限 + 4. 行数预算
const TIPPY_WHITELIST = new Set([
    "@import 'tippy.js/dist/tippy.css';",
    "@import 'tippy.js/dist/border.css';",
    "@import 'tippy.js/animations/shift-away-subtle.css';"
]);
const MAX_IMPORTANT_NON_EXEMPT = 124;
const MAX_SCSS_LINES = 600;
let importantNonExempt = 0;
let tippyImportCount = 0;
let maxFile = { rel: '', lines: 0 };

for (const f of allScss) {
    const rel = relOf(f);
    const raw = fs.readFileSync(f, 'utf8');
    const lines = raw.split('\n');
    const masks = codeMasksOf(lines);
    if (!isGovernanceExempt(rel)) {
        if (lines.length > MAX_SCSS_LINES) fail(`单文件超预算（>${MAX_SCSS_LINES} 行）${rel}: ${lines.length} 行`);
        if (lines.length > maxFile.lines) maxFile = { rel, lines: lines.length };
    }
    lines.forEach((line, idx) => {
        const cm = masks[idx];
        const imports = cm.match(/@import\b/g) || [];
        if (imports.length) {
            const trimmed = line.trim();
            if (rel === 'src/styles/plugins/_vendor-tippy.scss' && TIPPY_WHITELIST.has(trimmed)) tippyImportCount++;
            else fail(`禁止新增 @import（仅允许 _vendor-tippy.scss 内 3 行 tippy 纯 CSS 白名单）${rel}:${idx + 1}: ${trimmed}`);
        }
        const impCount = (cm.match(/!important/g) || []).length;
        if (!impCount || isGovernanceExempt(rel)) return;
        importantNonExempt += impCount;
        let cursor = 0;
        for (let k = 0; k < impCount; k++) {
            const pos = cm.indexOf('!important', cursor);
            cursor = pos + 10;
            const afterRaw = line.slice(pos + 10);
            if (!/^;?\s*\/\*\s*原因[：:][^*]+\*\//.test(afterRaw)) {
                fail(`未注明原因的 !important：${rel}:${idx + 1}（请在同行补 /* 原因：... */）`);
            }
        }
    });
}
if (tippyImportCount > 3) fail(`tippy @import 白名单数量异常：${tippyImportCount}（上限 3）`);
if (importantNonExempt > MAX_IMPORTANT_NON_EXEMPT) {
    fail(`非豁免 !important 数量 ${importantNonExempt} 超过治理后基线上限 ${MAX_IMPORTANT_NON_EXEMPT}（只减不增）`);
}
console.log(`[check-styles] @import 白名单使用 ${tippyImportCount}/3（其余 Sass @import 为 0）`);
console.log(`[check-styles] 非豁免 !important ${importantNonExempt}/${MAX_IMPORTANT_NON_EXEMPT}（全部带原因注释）`);
console.log(`[check-styles] 非豁免 SCSS 最大单文件 ${maxFile.rel}（${maxFile.lines}/${MAX_SCSS_LINES} 行）`);

// 5. CSS 产物体积预算（+5% 余量，基数为 Batch 3 治理后实测值）
const CHUNK_BASE_BYTES = {
    BaseLayout: 212478,
    timeline: 100914,
    activity: 71650,
    photos: 69914,
    links: 18460,
    index: 30005
};
const TOTAL_CSS_BASE_BYTES = 681640;

if (!skipDist) {
    if (!fs.existsSync(DIST_CSS_DIR)) {
        fail(`缺少 ${relOf(DIST_CSS_DIR)}，请先运行 astro build（或用 --no-dist 跳过产物预算）`);
    } else {
        const cssFiles = fs.readdirSync(DIST_CSS_DIR).filter((n) => n.endsWith('.css'));
        const budgets = {};
        for (const [name, baseBytes] of Object.entries(CHUNK_BASE_BYTES)) {
            const match = cssFiles.filter((n) => n.startsWith(`${name}.`));
            if (match.length !== 1) { fail(`找不到唯一的 CSS chunk ${name}.*.css（匹配到 ${match.length} 个）`); continue; }
            const file = match[0];
            const bytes = fs.statSync(path.join(DIST_CSS_DIR, file)).size;
            const budget = Math.ceil(baseBytes * 1.05);
            budgets[name] = { file, bytes, budget };
            if (bytes > budget) fail(`CSS 体积超预算 ${file}：${bytes} B > ${budget} B（基线 ${baseBytes} B + 5%）`);
        }
        const totalBytes = cssFiles.reduce((s, n) => s + fs.statSync(path.join(DIST_CSS_DIR, n)).size, 0);
        const totalBudget = Math.ceil(TOTAL_CSS_BASE_BYTES * 1.05);
        if (totalBytes > totalBudget) fail(`CSS 总体积超预算：${totalBytes} B > ${totalBudget} B（基线 ${TOTAL_CSS_BASE_BYTES} B + 5%）`);
        if (budgets.BaseLayout) console.log(`[check-styles] BaseLayout CSS ${budgets.BaseLayout.bytes} B / 预算 ${budgets.BaseLayout.budget} B`);
        console.log(`[check-styles] 全部 CSS chunk 总体积 ${totalBytes} B / 预算 ${totalBudget} B`);
    }
}

if (errors.length) {
    console.error(`\n[check-styles] 未通过（${errors.length} 项）：`);
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
}
console.log('[check-styles] 全部通过');
