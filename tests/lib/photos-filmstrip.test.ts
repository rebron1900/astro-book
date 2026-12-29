import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderObsidianBody } from '../../scripts/lib/blog-sync.mjs';
import { attachBlockCaptions } from '../../src/lib/blog/block-captions';

function readParams(html: string): Record<string, unknown> {
    const match = html.match(/data-params="([^"]+)"/);
    if (!match) throw new Error(`未找到 data-params：${html}`);
    return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
}

describe('photos 短代码介绍（caption）参数链路', () => {
    it('动态筛选模式透传 caption 并压平换行、支持中文冒号与引号', () => {
        const html = renderObsidianBody([
            '```photos',
            'album: leiduomanying',
            'caption: "2025 年五一：川西的「雪山与溪谷」"',
            '```'
        ].join('\n'));
        const params = readParams(html);
        expect(params.album).toBe('leiduomanying');
        expect(params.caption).toBe('2025 年五一：川西的「雪山与溪谷」');
    });

    it('静态 ids 锁定模式保留 caption，不被 locked 白名单丢弃', () => {
        const html = renderObsidianBody([
            '```photos',
            'ids: ["ph_a", "ph_b"]',
            'caption: "锁定这组图的介绍"',
            '```'
        ].join('\n'));
        const params = readParams(html);
        expect(params.ids).toEqual(['ph_a', 'ph_b']);
        expect(params.caption).toBe('锁定这组图的介绍');
        expect(params.album).toBeUndefined();
    });

    it('空 caption 不写入；超长 caption（>500 字）拒绝构建', () => {
        const empty = renderObsidianBody('```photos\nalbum: jieqi\ncaption: "   "\n```');
        expect(readParams(empty).caption).toBeUndefined();
        expect(() => renderObsidianBody(`\`\`\`photos\ncaption: "${'字'.repeat(501)}"\n\`\`\``)).toThrow(/500/);
    });
});

describe('photos / gallery 斜体行介绍折叠兼容', () => {
    it('紧随 blog-photos 的 <p><em>…</em></p> 折叠为 data-caption', () => {
        const html = `<blog-photos data-params="{&quot;album&quot;:&quot;jieqi&quot;}"></blog-photos>\n\n<p><em>五一川西徒步随手拍</em></p>`;
        expect(attachBlockCaptions(html)).toBe(
            `<blog-photos data-params="{&quot;album&quot;:&quot;jieqi&quot;}" data-caption="五一川西徒步随手拍"></blog-photos>`
        );
    });

    it('不跨标签错配 blog-gallery 与 blog-photos，也不覆盖已有 data-caption', () => {
        const cross = `<blog-photos data-params="{}"></blog-gallery><p><em>不该吞</em></p>`;
        expect(attachBlockCaptions(cross)).toBe(cross);

        const existing = `<blog-photos data-params="{}" data-caption="参数介绍"></blog-photos>\n<p><em>斜体介绍</em></p>`;
        expect(attachBlockCaptions(existing)).toBe(existing);
    });

    it('前一块无图注、隔段落后一块带斜体图注时，不回溯跨块错挂图注', () => {
        const html = `<blog-photos data-params="{&quot;album&quot;:&quot;a&quot;}"></blog-photos>\n<h2>标题</h2>\n<blog-photos data-params="{&quot;ids&quot;:[&quot;x&quot;]}"></blog-photos>\n<p><em>第二块图注</em></p>`;
        const out = attachBlockCaptions(html);
        const tags = out.match(/<blog-photos\b[^>]*>/g) ?? [];
        expect(tags).toHaveLength(2);
        expect(tags[0]).not.toContain('data-caption');
        expect(tags[1]).toContain('data-caption="第二块图注"');
        expect(out).not.toContain('<p><em>');
    });
});

describe('胶片横卷固定舞台高度与灯箱一致性守卫', () => {
    const component = readFileSync('src/components/blog/PhotosBlock.astro', 'utf8');
    const styles = readFileSync('src/styles/blocks/blog-embed/_gallery-photos.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/blog-embed/_photos-cards.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/blog-embed/_embed-cards-extras.scss', 'utf8');
    const scssBlock = styles.slice(styles.indexOf('/* 动态相册：胶片横卷'), styles.indexOf('.blog-embed-card {', styles.indexOf('/* 动态相册：胶片横卷')));

    it('舞台固定高度：宽容器 400px、窄容器（≤34rem）300px，不随单张照片比例改高度', () => {
        expect(scssBlock).toContain('height: 400px');
        expect(scssBlock).toContain('@container (max-width: 34rem)');
        expect(scssBlock).toContain('height: 300px');
        expect(scssBlock).not.toContain('transition: height');
        expect(component).not.toContain('style.height');
        expect(component).not.toContain('.offsetHeight');
    });

    it('主图与缩略图零裁切，旧 4:3 cover 裁切网格已移除，四角无比例角标', () => {
        expect(scssBlock).toContain('object-fit: contain');
        expect(component).not.toContain('blog-photos-grid');
        expect(component).not.toContain('blog-photo-item');
        expect(scssBlock).not.toContain('aspect-ratio: 4 / 3');
        expect(component).not.toContain('ratio-badge');
    });

    it('灯箱使用博客普通灯箱 openLightbox（非相册沉浸灯箱），并带 data-photo-hd 高清原图', () => {
        expect(component).toContain("import { openLightbox } from '../../lib/client/lightbox'");
        expect(component).not.toContain('openPhotoLightbox');
        expect(component).not.toContain('photo-lightbox');
        expect(component).toContain('data-photo-hd');
        expect(component).toContain("groupSelector: '.blog-photos-main'");
        // 保留排除标记，避免 zoom.ts 给主图重复绑一套点击
        expect(component).toContain('data-embed-card');
        expect(component).toContain('data-blog-photos');
    });

    it('手机缩略图无左右黑边：按钮透明底 + 图片按实际比例宽度自适应', () => {
        const thumbRule = scssBlock.slice(scssBlock.indexOf('/* 缩略图宽度由实际'), scssBlock.indexOf('/* 胶片画廊末尾'));
        expect(thumbRule).toContain('width: auto');
        expect(thumbRule).toContain('background: transparent');
        expect(thumbRule).toContain('width: auto');
        expect(thumbRule).toContain('height: 100%');
        expect(thumbRule).not.toContain('background: #14171d');
    });

    it('计数位于 EXIF 信息之后，介绍为卡片框外的 figcaption', () => {
        expect(component.indexOf('data-reel-headline')).toBeLessThan(component.indexOf('data-reel-count'));
        expect(component).not.toContain('blog-photos-head');
        expect(component).toContain('<figcaption class="blog-photos-caption">');
        expect(scssBlock).toContain('.markdown .blog-photos-figure > .blog-photos-caption');
        expect(scssBlock).not.toContain('.markdown .blog-photos > .blog-photos-caption');
    });

    it('结构：无框外层 figure 包住卡片 div，figcaption 在卡片 div 之外且在卡片之后', () => {
        const figureOpen = component.indexOf('<figure class="blog-photos-figure"');
        const cardOpen = component.indexOf('<div class="blog-photos" data-blog-photos data-embed-card');
        const captionIdx = component.indexOf('{caption && <figcaption class="blog-photos-caption">');
        const figureClose = component.lastIndexOf('</figure>');
        expect(figureOpen).toBeGreaterThanOrEqual(0);
        expect(cardOpen).toBeGreaterThan(figureOpen);
        expect(captionIdx).toBeGreaterThan(cardOpen);
        expect(figureClose).toBeGreaterThan(captionIdx);
        // figcaption 前面最后一个闭合标签是内层卡片 div 的 </div>，证明它在卡片 div 外面
        expect(component.lastIndexOf('</div>', captionIdx)).toBeGreaterThan(component.lastIndexOf('<div', captionIdx));
        // 卡片 div 内部不再包含 figcaption
        const cardInner = component.slice(cardOpen, component.lastIndexOf('</div>', captionIdx));
        expect(cardInner).not.toContain('<figcaption');
        // 外层 figure 自身不带卡片框样式，margin 归外层避免双重间距
        expect(scssBlock).toContain('.blog-photos-figure');
        const outerRule = scssBlock.slice(scssBlock.indexOf('.blog-photos-figure,'), scssBlock.indexOf('.blog-photos-stage {'));
        expect(outerRule).toContain('margin: 1.35rem 0');
        expect(outerRule).toContain('border: 0');
        expect(outerRule).toContain('.blog-photos {');
        expect(outerRule).toContain('margin: 0');
    });

    it('「查看全部」仅在动态筛选未展示全部结果时出现；静态 ids 或全部展示完则不渲染', () => {
        expect(component).toContain('hasMore = totalCount > photos.length');
        expect(component).toContain('{hasMore && (');
        expect(component).toContain('class="blog-photos-more"');
        expect(component).toContain('data-reel-more');
        expect(component).toContain('查看全部 →');
        const moreRule = scssBlock.slice(scssBlock.indexOf('.blog-photos-more img {'), scssBlock.indexOf('.blog-photos-more:hover'));
        expect(moreRule).toContain('blur(');
    });
});
