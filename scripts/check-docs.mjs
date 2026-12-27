#!/usr/bin/env node
/**
 * 轻量文档自检（纯 Node ESM，无第三方依赖，不修改仓库文件）。
 *
 * 用法：node scripts/check-docs.mjs
 * 退出码：0 = 全部通过；1 = 发现任一 error（逐行输出 `file:line: rule message`）。
 *
 * 规则范围：
 *  - 扫描 README.md、AGENTS.md、src 下各级 README.md、docs 下所有 .md（跳过 node_modules/.astro/dist/.git 等）。
 *  - broken-link：活跃文档相对 Markdown 链接目标存在性（archive 跳过）。
 *  - archive-banner：docs/archive 下各 .md 顶部归档标记。
 *  - secret-pattern / secret-bearer / placeholder-residue / encoding-replacement：全范围（含 archive）。
 *  - table-columns：活跃文档 GFM 表格列数一致性（archive 跳过）。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.astro', 'dist', '.git', '.cache', 'cache', '.garden', '.github']);

/** 递归收集 .md（或指定文件名），返回仓库相对 POSIX 路径。 */
function collectMarkdown(relDir, filter, out = []) {
    const absDir = path.join(ROOT, relDir);
    if (!existsSync(absDir)) return out;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) collectMarkdown(rel, filter, out);
        else if (entry.isFile() && filter(rel, entry.name)) out.push(rel);
    }
    return out;
}

function listTargetFiles() {
    // 根 README.md / AGENTS.md 若不存在则跳过，避免 readFileSync 抛裸 ENOENT 堆栈
    const set = new Set(['README.md', 'AGENTS.md'].filter((name) => existsSync(path.join(ROOT, name))));
    for (const rel of collectMarkdown('src', (_rel, name) => name === 'README.md')) set.add(rel);
    for (const rel of collectMarkdown('docs', (_rel, name) => name.endsWith('.md'))) set.add(rel);
    return [...set].sort();
}

function blankRange(chars, from, to) {
    for (let i = from; i < to; i += 1) {
        if (chars[i] !== '\n') chars[i] = ' ';
    }
}

/**
 * 屏蔽 Markdown 代码：始终屏蔽围栏代码块；inline=true 时再按 CommonMark 等长反引号串规则屏蔽行内代码。
 * 保持所有换行符不动，使返回字符串与原文字符下标、行号一一对应。
 */
function maskMarkdown(text, { inline = true } = {}) {
    const arr = text.split('');
    const lines = text.split('\n');
    const inFenceLine = new Uint8Array(lines.length);
    let offset = 0;
    let fenceChar = null;
    let fenceLen = 0;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const lineStart = offset;
        const lineEnd = offset + line.length; // 不含 \n
        offset = lineEnd + 1;

        if (fenceChar === null) {
            const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
            if (m) {
                fenceChar = m[1][0];
                fenceLen = m[1].length;
                inFenceLine[i] = 1;
                blankRange(arr, lineStart, lineEnd);
            }
        } else {
            inFenceLine[i] = 1;
            blankRange(arr, lineStart, lineEnd);
            const closeRe = new RegExp(`^ {0,3}\\${fenceChar}{${fenceLen},}\\s*$`);
            if (closeRe.test(line)) {
                fenceChar = null;
                fenceLen = 0;
            }
        }
    }

    if (!inline) return arr.join('');

    const fencedBefore = new Uint8Array(arr.length);
    let lineIdx = 0;
    for (let i = 0; i < arr.length; i += 1) {
        if (arr[i] === '\n') lineIdx += 1;
        fencedBefore[i] = inFenceLine[lineIdx];
    }

    let i = 0;
    while (i < arr.length) {
        if (arr[i] !== '`') {
            i += 1;
            continue;
        }
        if (fencedBefore[i]) {
            i += 1;
            continue;
        }
        let n = 1;
        while (i + n < arr.length && arr[i + n] === '`') n += 1;
        // 找等长闭合反引号串（前后都不是反引号）
        let closeEnd = -1;
        for (let k = i + n; k < arr.length; k += 1) {
            if (arr[k] !== '`') continue;
            if (fencedBefore[k]) break;
            let m = 1;
            while (k + m < arr.length && arr[k + m] === '`') m += 1;
            if (m === n && (k === 0 || arr[k - 1] !== '`')) {
                closeEnd = k + n;
                break;
            }
            k += m - 1;
        }
        if (closeEnd !== -1) {
            blankRange(arr, i, closeEnd);
            i = closeEnd;
        } else {
            i += n;
        }
    }
    return arr.join('');
}

function buildLineStarts(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i += 1) {
        if (text[i] === '\n') starts.push(i + 1);
    }
    return starts;
}

function lineNumberAt(lineStarts, offset) {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= offset) lo = mid;
        else hi = mid - 1;
    }
    return lo + 1;
}

function scanInlineDestination(prose, openParenIdx) {
    let start = openParenIdx + 1;
    while (start < prose.length && (prose[start] === ' ' || prose[start] === '\t' || prose[start] === '\n')) start += 1;
    if (start >= prose.length) return null;

    if (prose[start] === '<') {
        const closeAngle = prose.indexOf('>', start + 1);
        if (closeAngle !== -1 && prose.slice(start, closeAngle).indexOf('\n') === -1) {
            return { offset: start + 1, end: closeAngle + 1, raw: prose.slice(start + 1, closeAngle) };
        }
    }

    let i = start;
    let depth = 0;
    while (i < prose.length) {
        const ch = prose[i];
        if (ch === '\\' && i + 1 < prose.length) {
            i += 2;
            continue;
        }
        if (ch === '\n' || ch === ' ' || ch === '\t') break;
        if (ch === '(') depth += 1;
        else if (ch === ')') {
            if (depth === 0) break;
            depth -= 1;
        }
        i += 1;
    }
    if (i === start) return null;
    return { offset: start, end: i, raw: prose.slice(start, i) };
}

function extractLinkTargets(prose) {
    const results = [];
    // 扫描所有 ](destination 形式，目标允许成对平衡括号与 \( \) 转义
    let from = 0;
    while (from < prose.length) {
        const idx = prose.indexOf('](', from);
        if (idx === -1) break;
        const dest = scanInlineDestination(prose, idx + 1);
        if (dest) {
            results.push({ offset: dest.offset, raw: dest.raw.replace(/\\([()])/g, '$1') });
            from = dest.end;
        } else {
            from = idx + 2;
        }
    }
    // 引用式链接定义 [id]: target
    const refRe = /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]*)>|(\S+))/gm;
    let m;
    while ((m = refRe.exec(prose))) {
        results.push({ offset: m.index, raw: m[1] !== undefined ? m[1] : m[2] });
    }
    return results;
}

/** 返回一行中未转义竖线（|）的位置数组。 */
function unescapedPipePositions(line) {
    const pos = [];
    for (let i = 0; i < line.length; i += 1) {
        if (line[i] !== '|') continue;
        let backslashes = 0;
        for (let k = i - 1; k >= 0 && line[k] === '\\'; k -= 1) backslashes += 1;
        if (backslashes % 2 === 0) pos.push(i);
    }
    return pos;
}

function splitTableRow(line) {
    const trimmed = line.trim();
    const pipes = unescapedPipePositions(trimmed);
    const cuts = [-1, ...pipes, trimmed.length];
    const cells = [];
    for (let i = 0; i < cuts.length - 1; i += 1) {
        cells.push(trimmed.slice(cuts[i] + 1, cuts[i + 1]));
    }
    if (pipes.length === 0) return [trimmed];
    if (trimmed.startsWith('|')) cells.shift();
    if (pipes[pipes.length - 1] === trimmed.length - 1) cells.pop();
    return cells;
}

function isTableDelimiterRow(line) {
    if (!line.includes('-')) return false;
    const cells = splitTableRow(line);
    return cells.length >= 1 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
}

function checkTables(rel, nonCodeText, onIssue) {
    if (rel.startsWith('docs/archive/')) return;
    const lines = nonCodeText.split('\n');
    const isCandidate = (l) => l.trim() !== '' && unescapedPipePositions(l).length > 0;

    let i = 0;
    while (i < lines.length) {
        if (!isCandidate(lines[i])) {
            i += 1;
            continue;
        }
        let end = i;
        while (end < lines.length && isCandidate(lines[end])) end += 1;
        const group = lines.slice(i, end);
        const delimIdx = group.findIndex(isTableDelimiterRow);
        if (delimIdx !== -1) {
            const expected = splitTableRow(group[delimIdx]).length;
            for (let k = 0; k < group.length; k += 1) {
                const cols = splitTableRow(group[k]).length;
                if (cols !== expected) {
                    onIssue(i + k + 1, `表格列数 ${cols} 与表头分隔行的 ${expected} 列不一致（代码或文本中的裸 | 需转义为 \\|）`);
                }
            }
        }
        i = end;
    }
}

const SECRET_PATTERNS = [
    { rule: 'secret-pattern', re: /\bgh[psuor]_[A-Za-z0-9]{20,}(?![A-Za-z0-9])/g, label: '疑似 GitHub Token（gh*_ 长串）' },
    { rule: 'secret-pattern', re: /\bgithub_pat_[A-Za-z0-9_]{20,}(?![A-Za-z0-9_])/g, label: '疑似 GitHub Fine-grained PAT' },
    { rule: 'secret-pattern', re: /\bsk-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g, label: '疑似 API Secret Key（sk- 长串）' },
    { rule: 'secret-pattern', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}(?![A-Za-z0-9-])/g, label: '疑似 Slack Token' },
    { rule: 'secret-pattern', re: /\bAKIA[0-9A-Z]{16}(?![0-9A-Z])/g, label: '疑似 AWS Access Key ID' },
    { rule: 'secret-pattern', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g, label: 'PEM 私钥块头' }
];

const BEARER_RE = /\bBearer[ \t]+([A-Za-z0-9._~+/=-]{16,})/g;
const PLACEHOLDER_PROSE_RE = /\{\{[^{}\n]{1,200}\}\}/g;
const HARNESS_PLACEHOLDER_RE = /\{\{\s*(?:SECRET|PASSWORD|TOKEN|API_KEY)[A-Z0-9_]*\s*\}\}/gi;

function isPlaceholderBearer(value) {
    const v = value.toLowerCase();
    return (
        value.startsWith('<') ||
        value.includes('placeholder') ||
        value.includes('example') ||
        value.includes('your_') ||
        value.includes('redacted') ||
        /^(x+|\d+|0+|-+)$/.test(v) ||
        /^(.)\1{9,}$/.test(value)
    );
}

function pushIssue(issues, file, line, rule, message) {
    issues.push({ file, line, rule, message });
}

function main() {
    const files = listTargetFiles();
    const issues = [];
    const reported = new Set();
    const pushOnce = (file, line, rule, msg) => {
        const key = `${file}:${line}:${rule}`;
        if (reported.has(key)) return;
        reported.add(key);
        pushIssue(issues, file, line, rule, msg);
    };

    for (const rel of files) {
        const abs = path.join(ROOT, rel);
        const text = readFileSync(abs, 'utf8');
        const lineStarts = buildLineStarts(text);
        const lineAt = (idx) => lineNumberAt(lineStarts, idx);
        const prose = maskMarkdown(text, { inline: true });
        const nonCode = maskMarkdown(text, { inline: false });
        const isArchive = rel.startsWith('docs/archive/');

        // 1. 活跃文档相对 Markdown 链接
        if (!isArchive) {
            for (const item of extractLinkTargets(prose)) {
                let url = item.raw.trim();
                if (!url || url.startsWith('#') || url.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) continue;
                let target = url.split('#')[0].split('?')[0];
                if (!target) continue;
                try {
                    target = decodeURIComponent(target);
                } catch {
                    // 保留原始字符串继续查存在性
                }
                const resolved = target.startsWith('/')
                    ? path.resolve(ROOT, `.${target}`)
                    : path.resolve(path.dirname(abs), target);
                if (!existsSync(resolved)) {
                    pushOnce(rel, lineAt(item.offset), 'broken-link', `链接目标不存在：${url}`);
                }
            }
        }

        // 2. 归档横幅
        if (isArchive) {
            const head = text.split('\n').slice(0, 30).join('\n');
            if (!(head.includes('归档') && (head.includes('2026-12-27') || head.includes('历史记录')))) {
                pushOnce(rel, 1, 'archive-banner', '归档文档顶部 30 行内缺少归档标记（归档 + 2026-12-27 或 历史记录）');
            }
        }

        // 3a. 明文密钥扫描（原文含代码块）
        for (const { rule, re, label } of SECRET_PATTERNS) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(text))) {
                pushOnce(rel, lineAt(m.index), rule, label);
            }
        }
        BEARER_RE.lastIndex = 0;
        let bm;
        while ((bm = BEARER_RE.exec(text))) {
            if (!isPlaceholderBearer(bm[1])) {
                pushOnce(rel, lineAt(bm.index), 'secret-bearer', '疑似非占位 Bearer Token（示例请写 Bearer <placeholder>）');
            }
        }

        // 3b. 占位残留与乱码
        PLACEHOLDER_PROSE_RE.lastIndex = 0;
        let pm;
        while ((pm = PLACEHOLDER_PROSE_RE.exec(prose))) {
            pushOnce(rel, lineAt(pm.index), 'placeholder-residue', `正文残留 {{...}} 占位文本：${pm[0].slice(0, 40)}`);
        }
        HARNESS_PLACEHOLDER_RE.lastIndex = 0;
        let hm;
        while ((hm = HARNESS_PLACEHOLDER_RE.exec(text))) {
            pushOnce(rel, lineAt(hm.index), 'placeholder-residue', '残留环境脱敏占位标记（{{SECRET_...}} / {{PASSWORD_...}} 等）');
        }
        for (let idx = text.indexOf('\uFFFD'); idx !== -1; idx = text.indexOf('\uFFFD', idx + 1)) {
            pushOnce(rel, lineAt(idx), 'encoding-replacement', '文件包含 UTF-8 替换乱码 U+FFFD');
        }

        // 4. GFM 表格列数（活跃文档）
        checkTables(rel, nonCode, (line, msg) => pushOnce(rel, line, 'table-columns', msg));
    }

    issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));

    for (const it of issues) {
        console.log(`${it.file}:${it.line}: ${it.rule} ${it.message}`);
    }

    const activeCount = files.filter((f) => !f.startsWith('docs/archive/')).length;
    const archiveCount = files.length - activeCount;
    if (issues.length > 0) {
        console.log(`\ncheck-docs: FAIL — 扫描 ${files.length} 个 Markdown（活跃 ${activeCount} / 归档 ${archiveCount}），发现 ${issues.length} 处 error。`);
        process.exitCode = 1;
    } else {
        console.log(`check-docs: PASS — 扫描 ${files.length} 个 Markdown（活跃 ${activeCount} / 归档 ${archiveCount}），0 error。`);
    }
}

main();
