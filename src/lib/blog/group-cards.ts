/**
 * 正文内嵌卡片多列归组（纯呈现层，不改源 Markdown、RSS、搜索或发嘟降级链路）。
 *
 * 在 ContentMarkup.astro 渲染前把连续 ≥2 张同类型的卡片包进
 * `<div class="blog-card-group" data-card-group="...">`，交给 CSS 网格排成两列。
 * 仅允许两张同类型卡片之间隔空白、空 `<p>` 或 HTML 注释；隔正文、标题、图片或
 * 其他类型卡片即断开。跳过 `<pre>/<code>/<script>/<style>` 内部，不碰示例代码。
 */
import { parse, renderSync, type Node } from 'ultrahtml';

const ELEMENT_NODE = 1;
const TEXT_NODE = 2;
const COMMENT_NODE = 3;

/**
 * 纳入多列分组的 `blog-card` 类型。
 * `post`（文章）、`memo`（随记）、`music`（音乐，自带多列曲目网格）均保持单列；
 * 各分类月度统计卡片（若未来新增正文短代码）同样不纳入多列。
 */
const GROUPABLE_CARD_KINDS = new Set(['strava', 'media', 'reading', 'neodb', 'health']);
const SKIP_SUBTREE_TAGS = new Set(['pre', 'code', 'script', 'style', 'textarea']);

interface CardToken {
    type: 'card';
    node: Node;
    groupType: string;
}

interface GapToken {
    type: 'gap';
    node: Node;
    dropInGroup: boolean;
}

interface BreakToken {
    type: 'break';
    node: Node;
}

type Token = CardToken | GapToken | BreakToken;

function tagNameOf(node: Node): string {
    return (node.name || '').toLowerCase();
}

function decodeWhitespaceText(raw: string): string {
    return raw
        .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function isBlankText(node: Node): boolean {
    return node.type === TEXT_NODE && decodeWhitespaceText(node.value || '').trim() === '';
}

function isEmptyParagraph(node: Node): boolean {
    if (node.type !== ELEMENT_NODE || tagNameOf(node) !== 'p') return false;
    return (node.children || []).every((child) => isBlankText(child) || child.type === COMMENT_NODE);
}

function groupTypeOfCard(node: Node): string | null {
    if (node.type !== ELEMENT_NODE) return null;
    const tag = tagNameOf(node);
    if (tag === 'blog-card') {
        const kind = String(node.attributes?.kind ?? '').trim().toLowerCase();
        return GROUPABLE_CARD_KINDS.has(kind) ? kind : null;
    }
    if (tag === 'blog-bookmark') return 'bookmark';
    if (tag === 'ogcard') return 'ogcard';
    return null;
}

function isCardOnlyParagraph(node: Node): boolean {
    if (node.type !== ELEMENT_NODE || tagNameOf(node) !== 'p') return false;
    let cards = 0;
    for (const child of node.children || []) {
        if (isBlankText(child) || child.type === COMMENT_NODE) continue;
        if (groupTypeOfCard(child)) {
            cards += 1;
            continue;
        }
        return false;
    }
    return cards > 0;
}

/** 展开「只含卡片/空白/注释」的 `<p>`，让独立成段的卡片也能与同类型卡片连续成组。 */
function expandCardOnlyParagraphs(node: Node): void {
    if (node.type === ELEMENT_NODE && SKIP_SUBTREE_TAGS.has(tagNameOf(node))) return;
    if (!node.children?.length) return;

    const nextChildren: Node[] = [];
    for (const child of node.children) {
        if (isCardOnlyParagraph(child)) {
            for (const inner of child.children || []) {
                inner.parent = node;
                nextChildren.push(inner);
            }
        } else {
            nextChildren.push(child);
        }
    }
    node.children = nextChildren;
    for (const child of node.children) {
        if (child.type === ELEMENT_NODE) expandCardOnlyParagraphs(child);
    }
}

function tokenizeChildren(children: Node[]): Token[] {
    return children.map((node) => {
        const groupType = groupTypeOfCard(node);
        if (groupType) return { type: 'card', node, groupType };
        if (isBlankText(node) || node.type === COMMENT_NODE || isEmptyParagraph(node)) {
            return { type: 'gap', node, dropInGroup: node.type !== COMMENT_NODE };
        }
        return { type: 'break', node };
    });
}

function makeTextNode(value: string, parent: Node): Node {
    return { type: TEXT_NODE, value, parent } as Node;
}

function groupTokens(tokens: Token[]): Node[] {
    const out: Node[] = [];
    let i = 0;

    while (i < tokens.length) {
        const token = tokens[i];
        if (token.type !== 'card') {
            out.push(token.node);
            i += 1;
            continue;
        }

        const runIndices: number[] = [i];
        let lastCardPos = i;
        let cursor = i + 1;
        while (cursor < tokens.length) {
            const next = tokens[cursor];
            if (next.type === 'gap') {
                cursor += 1;
                continue;
            }
            if (next.type === 'card' && next.groupType === token.groupType) {
                runIndices.push(cursor);
                lastCardPos = cursor;
                cursor += 1;
                continue;
            }
            break;
        }

        if (runIndices.length < 2) {
            out.push(token.node);
            i += 1;
            continue;
        }

        const wrapper = {
            type: ELEMENT_NODE,
            name: 'div',
            attributes: { class: 'blog-card-group', 'data-card-group': token.groupType },
            children: [] as Node[]
        } as unknown as Node;

        const collected: Node[] = [];
        for (let pos = i; pos <= lastCardPos; pos++) {
            const t = tokens[pos];
            if (t.type === 'card' || (t.type === 'gap' && !t.dropInGroup)) {
                collected.push(t.node);
            }
        }
        for (const child of collected) {
            if (child.type === ELEMENT_NODE && wrapper.children!.length > 0) {
                wrapper.children!.push(makeTextNode('\n', wrapper));
            }
            child.parent = wrapper;
            wrapper.children!.push(child);
        }

        out.push(wrapper);
        for (let pos = lastCardPos + 1; pos < cursor; pos++) {
            out.push(tokens[pos].node);
        }
        i = cursor;
    }

    return out;
}

function isGroupWrapper(node: Node): boolean {
    return node.type === ELEMENT_NODE && tagNameOf(node) === 'div' && node.attributes?.class === 'blog-card-group';
}

function walkAndGroup(node: Node): void {
    if (node.type === ELEMENT_NODE && SKIP_SUBTREE_TAGS.has(tagNameOf(node))) return;
    if (isGroupWrapper(node)) return; // 已经包好的组不二次处理
    if (!node.children?.length) return;

    node.children = groupTokens(tokenizeChildren(node.children));
    for (const child of node.children) child.parent = node;
    for (const child of node.children) {
        if (child.type === ELEMENT_NODE) walkAndGroup(child);
    }
}

/** 对正文 HTML 做连续同类型卡片归组；空输入或无可分组内容时返回等价 HTML。 */
export function groupAdjacentCards(html: string): string {
    if (!html || !html.includes('<')) return html;
    const tree = parse(html);
    expandCardOnlyParagraphs(tree);
    walkAndGroup(tree);
    return renderSync(tree);
}
