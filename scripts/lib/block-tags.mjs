/**
 * 博客自定义块标签（<blog-card> / <blog-photos> / …）的属性解析。
 *
 * 渲染出来的标签属性顺序不应成为契约：早期实现用
 * `kind="([^"]+)"[^>]*id="([^"]+)"` 这类顺序敏感正则，属性一重排就会漏算隐私校验、
 * 漏算增量缓存键或丢降级文案。这里改成「先取开始标签，再按属性名读值」。
 *
 * 与 src/lib/blog/block-tags.ts 保持同一套实现（脚本层不能 import TS，故有镜像），
 * tests/lib/block-tags.test.ts 会对两边做逐例对拍。
 */

/**
 * 解码 HTML 属性实体（与 src/lib/blog/block-tags.ts 保持镜像实现）。
 *
 * 一次正则扫描：命名实体 + 十进制/十六进制数字实体；不二次解码。
 */
const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00a0'
};

export function decodeHtmlAttr(value) {
    return String(value ?? '').replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]*));/g, (whole, hex, dec, name) => {
        if (hex || dec) {
            const codePoint = hex ? parseInt(hex, 16) : Number(dec);
            if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return whole;
            try {
                return String.fromCodePoint(codePoint);
            } catch {
                return whole;
            }
        }
        const named = NAMED_ENTITIES[String(name).toLowerCase()];
        return named ?? whole;
    });
}

const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/** 解析一个开始标签（或整段 HTML）里出现的属性，返回 name → 已解码值。 */
export function parseTagAttributes(tag) {
    const attributes = {};
    const source = String(tag ?? '');
    ATTR_RE.lastIndex = 0;
    let match;
    while ((match = ATTR_RE.exec(source)) !== null) {
        const name = match[1].toLowerCase();
        // 同名属性以第一次出现为准（与浏览器/HTML 解析一致）
        if (!(name in attributes)) {
            attributes[name] = decodeHtmlAttr(match[2] ?? match[3] ?? match[4] ?? '');
        }
    }
    return attributes;
}

/** 找到某类自定义块的开始标签，返回 [{ attrs, tag, index }]。 */
export function findBlockTags(html, tagName) {
    const name = String(tagName ?? '').replace(/[^a-zA-Z0-9-]/g, '');
    if (!name) return [];
    const re = new RegExp(`<${name}\\b[^>]*>`, 'g');
    const source = String(html ?? '');
    const found = [];
    let match;
    while ((match = re.exec(source)) !== null) {
        found.push({ tag: match[0], attrs: parseTagAttributes(match[0]), index: match.index });
    }
    return found;
}

/** 找到某类自定义块的完整块（开始标签到闭合标签），返回 [{ attrs, block }]。 */
export function findBlockElements(html, tagName) {
    const name = String(tagName ?? '').replace(/[^a-zA-Z0-9-]/g, '');
    if (!name) return [];
    const re = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}>`, 'g');
    const source = String(html ?? '');
    const found = [];
    let match;
    while ((match = re.exec(source)) !== null) {
        found.push({ block: match[0], attrs: parseTagAttributes(match[0].slice(0, match[0].indexOf('>') + 1)) });
    }
    return found;
}
