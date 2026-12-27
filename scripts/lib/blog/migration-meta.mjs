/**
 * Ghost → Obsidian 迁移期敏感令牌脱敏、标签分流与跨平台安全文件名分配。
 */

const SECRET_PATTERNS = [
    { name: 'github_pat', re: /github_pat_[A-Za-z0-9_]{20,}/g },
    { name: 'github_ghp', re: /ghp_[A-Za-z0-9]{20,}/g },
    { name: 'github_gho', re: /gho_[A-Za-z0-9]{20,}/g },
    { name: 'github_ghu', re: /ghu_[A-Za-z0-9]{20,}/g },
    { name: 'github_ghs', re: /ghs_[A-Za-z0-9]{20,}/g },
    { name: 'github_ghr', re: /ghr_[A-Za-z0-9]{20,}/g },
    { name: 'aws_access_key', re: /\bAKIA[0-9A-Z]{16}\b/g },
    { name: 'slack_token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
    { name: 'openai_key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g }
];

export const REDACTED = '<REDACTED>';

/** 扫描文本里的敏感令牌，只返回类型与数量，绝不返回明文。 */
export function scanSecrets(text) {
    const hits = [];
    const source = String(text ?? '');
    for (const pattern of SECRET_PATTERNS) {
        const matches = source.match(pattern.re);
        if (matches && matches.length) hits.push({ name: pattern.name, count: matches.length });
    }
    return hits;
}

/** 替换敏感令牌为 <REDACTED>，返回 { text, replaced:[{name,count}] }。 */
export function redactSecrets(text) {
    let output = String(text ?? '');
    const replaced = [];
    for (const pattern of SECRET_PATTERNS) {
        let count = 0;
        output = output.replace(pattern.re, () => {
            count += 1;
            return REDACTED;
        });
        if (count > 0) replaced.push({ name: pattern.name, count });
    }
    return { text: output, replaced };
}

/** 内部标签从公开 tags 中分离。 */
export function splitTags(tags) {
    const list = Array.isArray(tags) ? tags : [];
    const publicTags = [];
    const places = [];
    const albums = [];
    const internal = [];
    let fullwidth = false;
    for (const raw of list) {
        const name = typeof raw === 'string' ? raw : String(raw?.name ?? '');
        const visibility = typeof raw === 'object' && raw ? raw.visibility : undefined;
        const clean = name.trim();
        if (!clean) continue;
        if (/^#?地点-/.test(clean)) {
            places.push(clean.replace(/^#?地点-/, ''));
            continue;
        }
        if (/^#?相册-/.test(clean)) {
            albums.push(clean.replace(/^#?相册-/, ''));
            continue;
        }
        if (clean === '#page-fullwidth' || clean === 'page-fullwidth' || clean === 'hash-page-fullwidth') {
            fullwidth = true;
            continue;
        }
        if (visibility && visibility !== 'public') {
            if (!internal.includes(clean)) internal.push(clean);
            continue;
        }
        if (!publicTags.includes(clean)) publicTags.push(clean);
    }
    return { tags: publicTags, places, albums, fullwidth, internal };
}

const FILENAME_MAP = new Map([
    ['\\', '＼'],
    ['/', '／'],
    [':', '：'],
    ['*', '＊'],
    ['?', '？'],
    ['"', '＂'],
    ['<', '＜'],
    ['>', '＞'],
    ['|', '｜'],
    ['[', '［'],
    [']', '］'],
    ['#', '＃'],
    ['^', '＾']
]);

/** 把标题清洗成跨平台安全的文件名（保留中文，替换非法字符为全角等价字符）。 */
export function sanitizeFilename(title) {
    let name = String(title ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/[\\/:*?"<>|#^\[\]]/g, (ch) => FILENAME_MAP.get(ch) ?? '_')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!name) name = '未命名';
    // 绝大多数文件系统单段上限 255 字节，中文 3 字节；留出重名后缀与 .md 的空间
    if ([...name].length > 80) name = [...name].slice(0, 80).join('').trim();
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = `_${name}`;
    return name;
}

/**
 * 同年重名分配文件名：按给定顺序（通常 published_at 升序）第一个保留原名，
 * 后续依次 `原名 (2)`、`原名 (3)`。大小写不敏感判重。
 */
export function assignFilenames(entries) {
    const used = new Set();
    const results = [];
    for (const entry of entries) {
        const base = sanitizeFilename(entry.title);
        let name = base;
        let order = 1;
        while (used.has(name.toLowerCase())) {
            order += 1;
            name = `${base} (${order})`;
        }
        used.add(name.toLowerCase());
        results.push({ ...entry, filename: name, duplicateOrder: order });
    }
    return results;
}

/** 找出帖子年份：published_at 优先；演示占位年份（<2000）退回 created_at。 */
export function yearOfPost(post) {
    const pub = new Date(post.published_at || post.created_at || Date.now());
    const created = new Date(post.created_at || post.published_at || Date.now());
    let year = Number.isFinite(pub.getTime()) ? pub.getFullYear() : NaN;
    if (!Number.isFinite(year) || year < 2000) {
        year = Number.isFinite(created.getTime()) ? created.getFullYear() : new Date().getFullYear();
    }
    return String(year);
}
