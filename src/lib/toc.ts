import { parseHTML } from 'linkedom';

export interface TocHeading {
    level: number;
    id: string;
    text: string;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * 书目边栏（V2）：
 * - 以文中最高级标题作为「顶层章」，自动生成两位等宽编目号 01 / 02 / 03…；
 * - 更低一级的 H3 / H4 归入所属章的 `.toc-cat-sublist`，子链接前带 — 短折号；
 * - 仅当存在子级标题时渲染右侧聚焦图标按钮（激活态无描边）。
 */
export function renderTocCat(items: TocHeading[]): string {
    const headings = items.filter((item) => item.id && item.text);
    if (!headings.length) return '';

    const topLevel = Math.min(...headings.map((item) => item.level));
    const groups: Array<{ main: TocHeading; subs: TocHeading[] }> = [];

    for (const item of headings) {
        if (item.level === topLevel || groups.length === 0) {
            groups.push({ main: item, subs: [] });
        } else {
            groups[groups.length - 1].subs.push(item);
        }
    }

    const hasSub = groups.some((group) => group.subs.length > 0);
    const numOf = (index: number) => String(index + 1).padStart(2, '0');

    const groupsHtml = groups
        .map((group, index) => {
            const main = `<a class="toc-cat-link" href="#${group.main.id}" data-toc-level="${group.main.level}"><span class="toc-cat-num" aria-hidden="true">${numOf(index)}</span><span class="toc-cat-text">${escapeHtml(group.main.text)}</span></a>`;
            const minSubLevel = group.subs.length ? Math.min(...group.subs.map((item) => item.level)) : 0;
            const sub = group.subs.length
                ? `<div class="toc-cat-sublist"><ul class="toc-cat-subitems">${group.subs
                      .map((item) => {
                          // 仅当本章存在更浅一级子标题（如 H3）时，更深一层（如 H4）才额外缩进
                          const cls =
                              item.level > minSubLevel
                                  ? 'toc-cat-link toc-cat-link--sub toc-cat-link--h4'
                                  : 'toc-cat-link toc-cat-link--sub';
                          return `<li class="toc-cat-subitem"><a class="${cls}" href="#${item.id}" data-toc-level="${item.level}"><span class="toc-cat-dash" aria-hidden="true">—</span><span class="toc-cat-text">${escapeHtml(item.text)}</span></a></li>`;
                      })
                      .join('')}</ul></div>`
                : '';
            const active = index === 0 ? ' is-branch-active' : '';
            return `<li class="toc-cat-group${active}" data-toc-group>${main}${sub}</li>`;
        })
        .join('');

    const focusBtn = hasSub
        ? `<button type="button" class="toc-cat-focus" data-toc-focus aria-pressed="false" aria-label="聚焦当前章" data-tip="聚焦当前章"><svg class="toc-cat-focus-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="toc-cat-focus-in" d="m7 4 5 5 5-5"></path><path class="toc-cat-focus-in" d="m7 20 5-5 5 5"></path><path class="toc-cat-focus-out" d="m7 9 5-5 5 5"></path><path class="toc-cat-focus-out" d="m7 15 5 5 5-5"></path></svg></button>`
        : '';

    return `<nav id="TableOfContents" class="toc-cat" data-toc-root><div class="toc-cat-head"><span class="toc-cat-title">目录</span>${focusBtn}</div><div class="toc-cat-rail-wrap"><span class="toc-cat-thumb" data-toc-thumb aria-hidden="true"></span><ul class="toc-cat-list">${groupsHtml}</ul></div></nav>`;
}

function tocGen(html: string): string {
    if (!html) return '';

    const { document } = parseHTML(html);

    const headings = [...document.querySelectorAll('h2,h3,h4')].map((el) => ({
        level: Number(el.tagName.slice(1)),
        id: el.id || '',
        text: (el.textContent ?? '').trim()
    }));

    return renderTocCat(headings);
}

export default tocGen;
