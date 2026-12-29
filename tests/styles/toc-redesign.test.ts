import { readdirSync, readFileSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';
import tocGen, { renderTocCat } from '../../src/lib/toc';

function block(source: string, selector: string): string {
    const start = source.indexOf(selector);
    if (start < 0) return '';
    const open = source.indexOf('{', start);
    if (open < 0) return '';
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === '{') depth += 1;
        else if (source[i] === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(open + 1, i);
        }
    }
    return '';
}

describe('TOC V2 书目边栏：结构、编号与聚焦按钮', () => {
    it('顶层章自动生成 01/02 编目号，子级 H3/H4 归入所属章的 sublist 并带 — 折号', () => {
        const html = renderTocCat([
            { level: 2, id: 'intro', text: '引言' },
            { level: 3, id: 'sub-a', text: '小节 A' },
            { level: 4, id: 'sub-a-1', text: '细项 A1' },
            { level: 2, id: 'next', text: '下一章' }
        ]);

        expect(html).toContain('class="toc-cat-title">目录</span>');
        expect(html).toContain('<span class="toc-cat-num" aria-hidden="true">01</span>');
        expect(html).toContain('<span class="toc-cat-num" aria-hidden="true">02</span>');
        expect(html).not.toContain('>03</span>');
        expect(html).toContain('class="toc-cat-sublist"');
        expect(html).toContain('class="toc-cat-subitems"');
        expect(html).toContain('class="toc-cat-dash" aria-hidden="true">—</span>');
        expect(html).toContain('toc-cat-link--h4');
        expect(html).toContain('data-toc-focus');
        expect(html).toContain('aria-pressed="false"');
        expect(html).toContain('data-tip="聚焦当前章"');
        // 默认态内向合拢、激活态外向展开的四段箭头路径
        expect(html).toContain('d="m7 4 5 5 5-5"');
        expect(html).toContain('d="m7 20 5-5 5 5"');
        expect(html).toContain('d="m7 9 5-5 5 5"');
        expect(html).toContain('d="m7 15 5 5 5-5"');
        expect(html).toContain('stroke-width="1.9"');
        // 鼠标悬停提示为纯 CSS data-tip，不内嵌任何分割线
        expect(html).not.toMatch(/<hr\b/);
    });

    it('整篇只有顶层标题时渲染 TOC 但不渲染聚焦按钮', () => {
        const html = renderTocCat([
            { level: 2, id: 'a', text: '一' },
            { level: 2, id: 'b', text: '二' }
        ]);
        expect(html).toContain('toc-cat-num');
        expect(html).not.toContain('data-toc-focus');
    });

    it('从 H3 起笔的文章以最高级标题作为顶层章（01 编号不丢），直接子项 H4 按普通一级子项渲染', () => {
        const html = renderTocCat([
            { level: 3, id: 'a', text: '一' },
            { level: 4, id: 'a1', text: '一·一' },
            { level: 3, id: 'b', text: '二' }
        ]);
        expect(html).toContain('>01</span>');
        expect(html).toContain('>02</span>');
        expect(html).toContain('class="toc-cat-link toc-cat-link--sub" href="#a1"');
        expect(html).not.toContain('toc-cat-link--h4');
    });

    it('跳级 H2+H4（无 H3）时 H4 作为首层子项不额外叠加 toc-cat-link--h4；存在 H3+H4 时才缩进 H4', () => {
        const skipped = renderTocCat([
            { level: 2, id: 'c1', text: '第一章' },
            { level: 4, id: 'c1-1', text: '直接 H4' },
            { level: 2, id: 'c2', text: '第二章' },
            { level: 3, id: 'c2-1', text: '标准 H3' },
            { level: 4, id: 'c2-1-1', text: '深层 H4' }
        ]);
        expect(skipped).toContain('class="toc-cat-link toc-cat-link--sub" href="#c1-1"');
        expect(skipped).toContain('class="toc-cat-link toc-cat-link--sub" href="#c2-1"');
        expect(skipped).toContain('class="toc-cat-link toc-cat-link--sub toc-cat-link--h4" href="#c2-1-1"');
    });

    it('tocGen 复用书目结构并继续保持锚点可用', () => {
        const html = tocGen('<h2 id="x">标题 X</h2><h3 id="y">小节 Y</h3><h2 id="z">标题 Z</h2>');
        expect(html).toContain('href="#x"');
        expect(html).toContain('href="#y"');
        expect(html).toContain('href="#z"');
        expect(html).not.toContain('href="#"');
        expect(html).not.toContain('TOC</strong>');
    });
});

describe('TOC V2 组件与样式约束', () => {
    const tocScss = readFileSync('src/styles/blocks/_article-toc.scss', 'utf8');
    const tocCss = compile('src/styles/blocks/_article-toc.scss', { style: 'expanded', quietDeps: true }).css;
    const mainScss = readFileSync('src/styles/main/_shell-base.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_layout-search.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_drawer-responsive.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_brand-status.scss', 'utf8');
    const tocAstro = readFileSync('src/components/islands/Toc.astro', 'utf8');
    const gardenAside = readFileSync('src/components/garden/GardenAside.astro', 'utf8');
    const gardenNote = readFileSync('src/components/garden/GardenNoteView.astro', 'utf8');

    it('标题行、聚焦按钮（常态 / hover / 激活态均零描边）与流动竖游标样式齐全', () => {
        const head = block(tocScss, '.toc-cat-head');
        expect(head).toContain('display: flex');
        expect(head).toContain('align-items: center');
        expect(head).toContain('justify-content: space-between');
        expect(head).toContain('margin-bottom: 10px');

        expect(tocScss).toContain('font-family: var(--font-mono)');
        expect(tocScss).toContain('font-size: 10.5px');
        expect(tocScss).toContain('font-variant-numeric: tabular-nums');
        expect(tocScss).toContain('width: 17px');
        expect(tocScss).toContain('flex-shrink: 0');

        const focus = block(tocScss, '.toc-cat-focus {');
        expect(focus).toContain('inline-size: 24px');
        expect(focus).toContain('block-size: 24px');
        expect(focus).toContain('padding: 0');
        expect(focus).toContain('border: 0');
        expect(focus).toContain('border-radius: var(--radius-thumb, 6px)');
        expect(focus).toContain('background: transparent');
        expect(focus).toContain('color: var(--toc-muted)');

        const focusHover = block(tocScss, '.toc-cat-focus:hover');
        expect(focusHover).toContain('color: var(--toc-ink)');
        expect(focusHover).toContain('color-mix(in srgb, var(--body-font-color) 6%, transparent)');
        expect(focusHover).not.toMatch(/border|outline/);

        const focusOn = block(tocScss, '.toc-cat-focus.is-on');
        expect(focusOn).toContain('border: 0');
        expect(focusOn).toContain('color: var(--color-link)');
        expect(focusOn).toContain('color-mix(in srgb, var(--color-link) 11%, transparent)');
        expect(focusOn).not.toMatch(/border-(inline|block|top|bottom|left|right)/);
        expect(tocScss).toContain('.toc-cat-focus:focus-visible');

        const rail = block(tocScss, '.toc-cat-rail-wrap');
        expect(rail).toContain('position: relative');
        expect(rail).toContain('padding-inline-start: 12px');
        expect(rail).toContain('border-inline-start: 1px solid var(--toc-line)');

        const thumb = block(tocScss, '.toc-cat-thumb {');
        expect(thumb).toContain('inset-inline-start: -1.5px');
        expect(thumb).toContain('width: 2.5px');
        expect(thumb).toContain('height: 20px');
        expect(thumb).toContain('border-radius: 2px');
        expect(thumb).toContain('background: var(--color-link)');
        expect(thumb).toContain('cubic-bezier(0.22, 1, 0.36, 1)');

        expect(tocScss).toMatch(
            /\.toc-cat\.is-focused\s+\.toc-cat-group:not\(\.is-branch-active\)\s+\.toc-cat-sublist\s*\{[^}]*grid-template-rows:\s*0fr/
        );
        expect(tocScss).toContain('padding: 0 0 4px 20px');
        expect(tocScss).toContain('@media (prefers-reduced-motion: reduce)');
        expect(tocCss).toContain('.toc-cat-thumb');
    });

    it('全主题覆盖书目边栏令牌，且书目内清除旧 5px 粗竖条', () => {
        for (const theme of ['onojyun', 'dark', 'christmas', 'yayu', 'yuhang', 'herblue', 'dbushell']) {
            expect(tocScss).toContain(`html.${theme} .toc-cat`);
        }
        expect(tocScss).toContain('html.auto .toc-cat');
        expect(mainScss).not.toContain('a::before');
        expect(mainScss).not.toMatch(/\.book-toc-content\s*\{[\s\S]*?a\.active\s*\{[\s\S]*?&::before/);
    });

    it('博客与花园共用书目 TOC，反链区无分割线，TOP 与加入评论统一迁至全局悬浮工具栏', () => {
        expect(tocAstro).toContain('set:html={html}');
        expect(tocAstro).not.toContain('加入评论');
        expect(tocAstro).not.toContain('TOC</strong>');
        expect(tocAstro).not.toContain('border');

        expect(gardenAside).toContain('set:html={tocHtml}');
        expect(gardenAside).not.toContain('<strong>TOC</strong>');
        expect(gardenAside).not.toContain('garden-comments-jump');
        expect(gardenAside).not.toMatch(/border-(top|block-start)/);

        expect(gardenNote).toContain('renderTocCat');
        expect(gardenNote).not.toContain('TOC</strong>');

        expect(tocScss).not.toContain('.toc-cat-actions');
        const floatingRail = readFileSync('src/components/layout/FloatingRail.astro', 'utf8');
        expect(floatingRail).toContain('加入评论');
        expect(floatingRail).toContain('data-jump-comments');
        expect(floatingRail).toContain('data-scroll-to-top');

        const backlinks = readFileSync('src/components/blog/Backlinks.astro', 'utf8');
        expect(backlinks).not.toMatch(/border-(top|block-start)/);
        expect(backlinks).not.toMatch(/<hr\b/);
    });

    it('显式清零 .toc-cat-group / .toc-cat-subitem 外边距，隔离移动端抽屉旧规则，锁定紧凑间距', () => {
        const list = block(tocScss, '.toc-cat-list,');
        expect(list).toContain('margin: 0');
        expect(list).toContain('padding: 0');
        expect(list).toContain('gap: 2px');

        const liReset = block(tocScss, 'aside nav.toc-cat ul li,');
        expect(liReset).toContain('margin: 0');
        expect(liReset).toContain('padding: 0');
        expect(tocScss).toContain('.toc-cat .toc-cat-group');
        expect(tocScss).toContain('.toc-cat .toc-cat-subitem');

        const subitems = block(tocScss, 'aside nav.toc-cat ul ul,');
        expect(subitems).toContain('margin: 0');
        expect(subitems).toContain('padding: 0');
        expect(subitems).toContain('gap: 1px');

        const subLink = block(tocScss, '.toc-cat a.toc-cat-link--sub {');
        expect(subLink).toContain('padding: 3.5px 4px');
        expect(subLink).toContain('line-height: 1.4');

        const activeLink = block(tocScss, '.toc-cat a.toc-cat-link.active {');
        expect(activeLink).toContain('background: transparent');

        // 移动端抽屉旧列表与链接规则不得串台到 V2 书目边栏
        expect(mainScss).toContain('nav:not(.toc-cat) ul {');
        expect(mainScss).toContain('nav:not(.toc-cat) ul li {');
        expect(mainScss).toContain('nav:not(.toc-cat) ul ul {');
        expect(mainScss).toContain('a:not(.toc-cat-link):not(.nl-credit-link) {');
        expect(mainScss).toContain('a:not(.toc-cat-link):not(.nl-credit-link).active');
    });
});

describe('全站侧栏零横向分割线', () => {
    it('时间线分类侧栏移除全部 tside-divider，并改用留白 gap', () => {
        const tplDir = 'src/components/islands/timeline-sidebar';
        const sidebar = [
            readFileSync('src/components/islands/TimelineSidebar.astro', 'utf8'),
            ...readdirSync(tplDir)
                .filter((name) => name.endsWith('.astro'))
                .sort()
                .map((name) => readFileSync(`${tplDir}/${name}`, 'utf8'))
        ].join('\n');
        const scssDir = 'src/styles/blocks/timeline-sidebar';
        const sidebarScss = [
            readFileSync('src/styles/blocks/_timeline-sidebar.scss', 'utf8'),
            ...readdirSync(scssDir)
                .filter((name) => name.endsWith('.scss'))
                .sort()
                .map((name) => readFileSync(`${scssDir}/${name}`, 'utf8'))
        ].join('\n');
        const compiledScss = compile('src/styles/blocks/_timeline-sidebar.scss').css;
        expect(sidebar).not.toContain('tside-divider');
        expect(sidebar).not.toMatch(/<hr\b/);
        expect(sidebarScss).not.toContain('tside-divider');
        expect(compiledScss).not.toContain('tside-divider');
        const tside = block(sidebarScss, '.tside {');
        expect(tside).toContain('gap: 1.4rem');
        expect(block(compiledScss, '.tside {')).toContain('gap: 1.4rem');
    });

    it('运动 / 足迹右侧栏移除 ex-stats-divider、筛选与区块顶线，并增大 gap', () => {
        const activity = readFileSync('src/pages/activity.astro', 'utf8');
        const stats = readFileSync('src/components/islands/ExerciseStats.tsx', 'utf8');
        const baseScss = readFileSync('src/styles/pages/exercise/base/_layout-header.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/base/_tabs-cards.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/base/_timeline-responsive.scss', 'utf8');
        const statsScss = readFileSync('src/styles/pages/exercise/stats/_overview-calendar.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/stats/_bars-marks.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/stats/_records-best.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/stats/_overview-detail.scss', 'utf8');

        expect(activity).not.toContain('ex-stats-divider');
        expect(activity).not.toMatch(/<hr\b/);
        expect(stats).not.toContain('ex-stats-divider');
        expect(stats).not.toMatch(/<hr\b/);
        expect(baseScss).not.toContain('.ex-stats-divider');

        for (const selector of ['.ex-sidebar {', '.ex-stats-stack {']) {
            expect(block(baseScss, selector)).toContain('gap: 1.25rem');
        }

        expect(block(statsScss, '.ex-stats-filter {')).not.toContain('border-block-start');
        expect(block(statsScss, '.ex-ov-section {')).not.toContain('border-block-start');
        // 柱状图坐标轴基线与悬浮气泡内部结构必须保留
        expect(statsScss).toContain('.ex-stats-bar-track');
        expect(statsScss).toContain('.ex-cal-tip');
    });

    it('花园左栏返回博客入口不再使用顶部分割线', () => {
        const gardenMenuScss = readFileSync('src/styles/blocks/garden-menu.scss', 'utf8');
        expect(block(gardenMenuScss, '.garden-return-nav {')).not.toContain('border-block-start');
    });
});
