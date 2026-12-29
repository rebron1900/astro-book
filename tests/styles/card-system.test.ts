import { readFileSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

function extractMixin(source: string, name: string): string {
    const start = source.indexOf(`@mixin ${name}`);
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

function ruleBody(css: string, selector: string): string | null {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (match[1].trim() === selector) return match[2];
    }
    return null;
}

describe('全站卡片精修系统（12px 圆角 · A 柔亮纸卡 · B2 6px 印章 · 无缝随记气泡）', () => {
    const defaultsScss = readFileSync('src/styles/_defaults.scss', 'utf8');
    const christmasScss = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
    const newsletterScss = readFileSync('src/styles/blocks/newsletter/_base-tokens.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/newsletter/_mixins.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/newsletter/_inline-sidebar.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/newsletter/_dialog-credit.scss', 'utf8');
    const blogEmbedScss = readFileSync('src/styles/blocks/blog-embed/_gallery-photos.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/blog-embed/_photos-cards.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/blog-embed/_embed-cards-extras.scss', 'utf8');
    const stravaScss = readFileSync('src/styles/blocks/_strava-card.scss', 'utf8');
    const healthScss = readFileSync('src/styles/blocks/_health-card.scss', 'utf8');
    const badgeScss = readFileSync('src/styles/blocks/_badge.scss', 'utf8');
    const readingScss = readFileSync('src/styles/blocks/_reading-card.scss', 'utf8');
    const reactionScss = readFileSync('src/styles/blocks/_reaction.scss', 'utf8');
    const tagsScss = readFileSync('src/styles/pages/tags.scss', 'utf8');
    const linksScss = readFileSync('src/styles/pages/links/_page-friends.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/links/_media-rating.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/links/_collections-filter.scss', 'utf8');
    const archivesScss = readFileSync('src/styles/pages/archives.scss', 'utf8');
    const footprintScss = readFileSync('src/styles/pages/exercise/footprint/_stage-panel.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/footprint/_chips-points.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/footprint/_tooltips-filter.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/exercise/footprint/_modal-responsive.scss', 'utf8');
    const timelineCss = compile('src/styles/pages/timeline.scss', { style: 'expanded', quietDeps: true }).css;
    const bookCss = compile('src/styles/book.scss', { style: 'expanded', quietDeps: true }).css;
    const blogEmbedCss = compile('src/styles/blocks/_blog-embed.scss', { style: 'expanded', quietDeps: true }).css;
    const exerciseCss = compile('src/styles/pages/exercise.scss', { style: 'expanded', quietDeps: true }).css;
    const activityCss = compile('src/styles/pages/activity.scss', { style: 'expanded', quietDeps: true }).css;
    const archivesCss = compile('src/styles/pages/archives.scss', { style: 'expanded', quietDeps: true }).css;
    const linksCss = compile('src/styles/pages/links.scss', { style: 'expanded', quietDeps: true }).css;
    const nowCss = compile('src/styles/pages/now.scss', { style: 'expanded', quietDeps: true }).css;
    const tagsCss = compile('src/styles/pages/tags.scss', { style: 'expanded', quietDeps: true }).css;
    const photosCss = compile('src/styles/pages/photos.scss', { style: 'expanded', quietDeps: true }).css;

    it('_defaults.scss 定义全局同心圆角令牌（12px / 8px / 6px）并补齐 --radius-lg 与 squircle 渐进增强', () => {
        expect(defaultsScss).toContain('--radius-card: 12px;');
        expect(defaultsScss).toContain('--radius-card-round: 12px;');
        expect(defaultsScss).toContain('--radius-media: 8px;');
        expect(defaultsScss).toContain('--radius-thumb: 6px;');
        expect(defaultsScss).toContain('--radius-lg: var(--radius-card);');
        expect(defaultsScss).toMatch(/@supports\s*\(corner-shape:\s*squircle\)\s*\{[\s\S]*--radius-card:\s*16px;[\s\S]*--radius-media:\s*10px;/);
        expect(bookCss).toContain('--radius-card: 12px;');
        expect(bookCss).toContain('--radius-card-round: 12px;');
        expect(bookCss).toMatch(/@supports\s*\(corner-shape:\s*squircle\)\s*\{[\s\S]*--radius-card:\s*16px;[\s\S]*--radius-media:\s*10px;/);
    });

    it('全站标准主卡片与内嵌媒体启用 corner-shape: squircle', () => {
        for (const selector of [
            '.ledger-post',
            '.neodb-card',
            '.strava-card',
            '.exercise-month-card',
            '.music-card',
            '.tside-wormhole',
            '.tside-action'
        ]) {
            const body = ruleBody(timelineCss, selector) ?? '';
            expect(body, `${selector} 应启用 corner-shape: squircle`).toContain('corner-shape: squircle');
        }

        for (const selector of [
            '.blog-photos',
            '.blog-photos-stage',
            '.blog-bookmark',
            '.blog-bookmark-thumb'
        ]) {
            const body = ruleBody(blogEmbedCss, selector) ?? '';
            expect(body, `${selector} 应启用 corner-shape: squircle`).toContain('corner-shape: squircle');
        }

        for (const selector of ['.nl--inline', '.nl--sidebar .nl-trigger', '.nl-dialog']) {
            const body = ruleBody(bookCss, selector) ?? '';
            expect(body, `${selector} 应启用 corner-shape: squircle`).toContain('corner-shape: squircle');
        }

        expect(ruleBody(exerciseCss, '.ex-map-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(exerciseCss, '.ex-map-hero.is-stuck') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(exerciseCss, '.ex-fp-map-wrap') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(activityCss, '.act-mode--footprint .ex-fp-map-wrap') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(activityCss, '.act-mode--footprint .ex-fp-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(archivesCss, '.archive-page .archive-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(linksCss, '.pv-page .pv-friend-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(linksCss, '.pv-page .pv-media-cover') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(linksCss, '.pv-page .pv-collection-item') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(linksCss, '.pv-page .pv-month-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(linksCss, '.pv-page .neodb-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(tagsCss, '.tags-page .tag-card') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(photosCss, '.canvas-empty') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(photosCss, '.canvas-fallback-item') ?? '').toContain('corner-shape: squircle');
        expect(ruleBody(photosCss, '.photo-filter-popover') ?? '').toContain('corner-shape: squircle');
        expect(nowCss).toContain('corner-shape: squircle');
    });

    it('全套 7 主题与圣诞夜主题均定义方案 A 纸面、运动染色基色与 B2 语义角标色', () => {
        const expectedSurfaces: Record<string, string> = {
            'theme-light': '#f8f8f6',
            'theme-onojyun': '#efe9dc',
            'theme-dark': '#202124',
            'theme-yayu': '#2a2822',
            'theme-herblue': '#12152a',
            'theme-yuhang': '#4e4944',
            'theme-dbushell': '#413a3a'
        };

        for (const [mixinName, surfaceHex] of Object.entries(expectedSurfaces)) {
            const body = extractMixin(defaultsScss, mixinName);
            expect(body, `${mixinName} 应存在`).not.toBe('');
            expect(body).toContain(`--surface-card: ${surfaceHex};`);
            expect(body).toContain('--surface-card-border:');
            expect(body).toContain('--surface-card-shadow:');
            expect(body).toContain(`--surface-card-strava-base: ${surfaceHex};`);
            expect(body).toContain('--surface-card-strava-pct:');
            expect(body).toContain('--badge-level-5:');
            expect(body).toContain('--badge-level-1:');
            expect(body).toContain('--badge-rating-ink:');
        }

        // 暗色系主题提亮语义色，确保高对比度
        for (const darkMixin of ['theme-dark', 'theme-yayu', 'theme-herblue', 'theme-yuhang', 'theme-dbushell']) {
            const body = extractMixin(defaultsScss, darkMixin);
            expect(body).toContain('--badge-level-5: #4ade80;');
            expect(body).toContain('--badge-level-4: #2dd4bf;');
            expect(body).toContain('--badge-level-3: #fbbf24;');
            expect(body).toContain('--badge-level-2: #fb923c;');
            expect(body).toContain('--badge-level-1: #f87171;');
        }

        // 圣诞主题也定义完整表面与提亮语义色
        expect(christmasScss).toContain('--surface-card:');
        expect(christmasScss).toContain('--surface-card-border:');
        expect(christmasScss).toContain('--surface-card-strava-base:');
        expect(christmasScss).toContain('--badge-level-5: #4ade80;');
    });

    it('_newsletter.scss 与 _blog-embed.scss 清除悬空未定义变量并接入统一纸面与圆角', () => {
        expect(blogEmbedScss).not.toContain('--bg-secondary');
        expect(blogEmbedScss).toContain('background: var(--surface-card);');
        expect(blogEmbedScss).toContain('border-radius: var(--radius-card);');

        expect(newsletterScss).not.toContain('--radius-xl');
        expect(newsletterScss).toContain('--nl-bg: var(--surface-card);');
        expect(newsletterScss).toContain('--nl-radius: var(--radius-card);');
        expect(newsletterScss).toContain('--nl-border: var(--surface-card-border);');
    });

    it('单次运动卡保持染色混色公式且统一 12px 圆角，健康卡使用中性纸面', () => {
        expect(stravaScss).toContain('border-radius: var(--radius-card);');
        expect(stravaScss).toContain(
            'background: color-mix(in srgb, var(--surface-card-strava-base, var(--surface-card)) var(--surface-card-strava-pct, 91%), var(--strava-color));'
        );
        expect(stravaScss).toContain('border: 1px solid var(--surface-card-border);');

        expect(healthScss).toContain('background: var(--surface-card);');
    });

    it('右上角 Badge 全站统一 B2（6px 光学同心小印章）并适配暗色语义色', () => {
        expect(badgeScss).toContain('min-block-size: 21px;');
        expect(badgeScss).toContain('padding: 0 7px;');
        expect(badgeScss).toContain('border-radius: var(--radius-thumb, 6px);');
        expect(badgeScss).toContain('font-weight: 650;');
        expect(badgeScss).toContain('color-mix(in srgb, #{$ink-var} 8%, transparent)');
        expect(badgeScss).toContain('color-mix(in srgb, #{$ink-var} 24%, transparent)');

        expect(healthScss).toContain('--badge-ink: var(--badge-level-5');
        expect(readingScss).toContain('@include card-badge-neutral;');
        expect(readingScss).toContain('border: 1px dashed');
        expect(tagsScss).toContain('border-radius: var(--radius-thumb, 6px);');
        expect(linksScss).toContain('border-radius: var(--radius-thumb, 6px);');
        expect(linksScss).toContain('var(--badge-rating-ink');
        expect(archivesScss).toContain('border-radius: var(--radius-card);');
        expect(archivesScss).toContain('background: var(--surface-card);');

        const ratingRule = ruleBody(timelineCss, '.neodb-card .rating') ?? '';
        expect(ratingRule).toContain('border-radius: var(--radius-thumb, 6px)');
        expect(ratingRule).toContain('min-block-size: 21px');
        expect(ratingRule).toContain('var(--badge-rating-ink');
    });

    it('随记卡片保留气泡尾巴，四角统一 12px 普通圆角（不启用 squircle）并无缝衔接；窄屏吸顶足迹地图保持 12px 仅底角普通圆角', () => {
        const memoRule = ruleBody(timelineCss, '.memo-block') ?? '';
        expect(memoRule).toContain('--bubble-bg: var(--surface-card)');
        expect(memoRule).toContain('--memo-border-color: var(--surface-card-border)');
        expect(memoRule).toContain('border: 1px solid var(--memo-border-color)');
        expect(memoRule).toContain('border-radius: var(--radius-card-round, 12px)');
        expect(memoRule).not.toContain('corner-shape: squircle');
        expect(memoRule).not.toContain('var(--radius-thumb) var(--radius-card)');
        expect(memoRule).not.toContain('inset 0 0 0 1px');

        const stickyFootprintBlock = footprintScss.slice(footprintScss.indexOf('border-radius: 0 0 var(--radius-card-round'));
        expect(stickyFootprintBlock).toContain('border-radius: 0 0 var(--radius-card-round, 12px) var(--radius-card-round, 12px);');
        expect(stickyFootprintBlock).toContain('corner-shape: round;');
        expect(stickyFootprintBlock.slice(0, 260)).not.toContain('corner-shape: squircle');

        const tailRule = ruleBody(timelineCss, '.memo-block::before') ?? '';
        expect(tailRule).toContain('z-index: 1');
        expect(tailRule).toContain('background: var(--bubble-bg)');
        expect(tailRule).toContain('border-left: 1px solid var(--memo-border-color)');
        expect(tailRule).toContain('border-bottom: 1px solid var(--memo-border-color)');
        expect(tailRule).toContain('transform: rotate(45deg)');
        const topMatch = tailRule.match(/top:\s*([0-9.]+)rem/);
        expect(topMatch, '.memo-block::before 应定义 rem 级 top 偏移').not.toBeNull();
        expect(Number(topMatch?.[1])).toBeGreaterThanOrEqual(0.94);

        const textWrapRule = ruleBody(timelineCss, '.memo-text-wrap') ?? '';
        expect(textWrapRule).toContain('z-index: 2');

        // reaction 与 timeline hover 不再向 .memo-block 写入 inset 1px 描边
        expect(reactionScss).not.toContain('inset 0 0 0 1px color-mix(in srgb, var(--color-link)');
        expect(reactionScss).toContain('--rd-card-bg: var(--surface-card);');
        expect(timelineCss).not.toContain('inset 0 0 0 1px color-mix(in srgb, var(--color-link)');
    });

    it('各页面卡片 SCSS 编译零错误且文章卡不新增配图结构', () => {
        for (const entry of [
            'src/styles/pages/archives.scss',
            'src/styles/pages/links.scss',
            'src/styles/pages/tags.scss',
            'src/styles/pages/activity.scss',
            'src/styles/pages/exercise.scss',
            'src/styles/pages/now.scss',
            'src/styles/pages/photos.scss',
            'src/styles/blocks/_blog-embed.scss',
            'src/styles/blocks/comments.scss',
            'src/styles/blocks/garden-popover.scss',
            'src/styles/blocks/garden-menu.scss',
            'src/styles/blocks/og-card.scss'
        ]) {
            const compiled = compile(entry, { style: 'expanded', quietDeps: true }).css;
            expect(compiled.length).toBeGreaterThan(0);
        }

        const listAstro = readFileSync('src/components/islands/List.astro', 'utf8');
        const postCardStart = listAstro.indexOf('class="ledger-post timeline-post-card"');
        const postCardEnd = listAstro.indexOf('</article>', postCardStart);
        const postCardHtml = listAstro.slice(postCardStart, postCardEnd);
        expect(postCardHtml).not.toContain('post-thumb');
        expect(postCardHtml).not.toContain('<img');

        // 文章卡片 padding 与其他时间线主卡片（strava / health / music）保持同一档
        const postRule = ruleBody(timelineCss, '.ledger-post') ?? '';
        expect(postRule).toContain('padding: 0.8rem 0.9rem 0.85rem');
    });
});
