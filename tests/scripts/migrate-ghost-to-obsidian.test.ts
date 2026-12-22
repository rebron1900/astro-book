import { describe, expect, it } from 'vitest';
import {
    REDACTED,
    assignFilenames,
    convertGhostHtml,
    createConvertContext,
    redactSecrets,
    sanitizeFilename,
    scanSecrets,
    splitTags,
    yearOfPost
} from '../../scripts/lib/blog-migration.mjs';

describe('Ghost → Obsidian 迁移：标签与文件名', () => {
    it('分离内部标签：地点/相册/fullwidth 不进入公开 tags', () => {
        const result = splitTags([
            { name: '随笔', visibility: 'public' },
            { name: '#地点-五台山', visibility: 'internal' },
            { name: '#相册-徒步', visibility: 'internal' },
            { name: '#page-fullwidth', visibility: 'internal' },
            { name: '草稿标签', visibility: 'internal' }
        ]);
        expect(result.tags).toEqual(['随笔']);
        expect(result.places).toEqual(['五台山']);
        expect(result.albums).toEqual(['徒步']);
        expect(result.fullwidth).toBe(true);
    });

    it('标题文件名清洗非法字符并保留中文', () => {
        expect(sanitizeFilename('社交应用: [自省] / 更新?')).toBe('社交应用： ［自省］ ／ 更新？');
        expect(sanitizeFilename('。。')).toBe('。。');
        expect(sanitizeFilename('   ')).toBe('未命名');
    });

    it('同年重名追加 (2)(3)，大小写不敏感判重', () => {
        const assigned = assignFilenames([
            { title: '一言', slug: 'yi-yan' },
            { title: '一言', slug: 'yi-yan-2' },
            { title: '一言', slug: 'yi-yan-3' },
            { title: 'Same', slug: 'same' },
            { title: 'same', slug: 'same-2' }
        ]);
        expect(assigned.map((item) => item.filename)).toEqual(['一言', '一言 (2)', '一言 (3)', 'Same', 'same (2)']);
    });

    it('演示占位年份（1900）回退 created_at 年份', () => {
        expect(yearOfPost({ published_at: '1900-01-01T16:16:00.000+07:36', created_at: '2023-05-13T16:12:12.000+08:00' })).toBe('2023');
        expect(yearOfPost({ published_at: '2018-08-19T12:38:26.000+08:00', created_at: '2018-08-19T12:38:11.000+08:00' })).toBe('2018');
    });
});

describe('Ghost → Obsidian 迁移：特殊块转换', () => {
    const convert = (html: string, slugs: string[] = []) => {
        const ctx = createConvertContext({ slugs });
        const { markdown } = convertGhostHtml(html, { ctx, slug: 'demo' });
        return { markdown, ctx };
    };

    it('kg-image-card → 单图 markdown，宽图/图注有约定标记', () => {
        const { markdown } = convert(
            '<figure class="kg-card kg-image-card kg-width-wide kg-card-hascaption"><img src="https://cdn.example/a.jpg" alt="山"><figcaption>图注</figcaption></figure>'
        );
        expect(markdown).toContain('![山](https://cdn.example/a.jpg) <!-- wide -->');
        expect(markdown).toContain('*图注*');
    });

    it('kg-gallery-card → ```gallery 静态块', () => {
        const { markdown } = convert(
            '<figure class="kg-card kg-gallery-card"><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://cdn.example/1.jpg" alt="一"></div><div class="kg-gallery-image"><img src="https://cdn.example/2.jpg"></div></div></figure>'
        );
        expect(markdown).toMatch(/```gallery\nhttps:\/\/cdn\.example\/1\.jpg \| 一\nhttps:\/\/cdn\.example\/2\.jpg\n```/);
    });

    it('kg-code-card → 原生 fenced code 并保留语言', () => {
        const { markdown } = convert(
            '<figure class="kg-card kg-code-card"><pre><code class="language-yaml">services:\n  app: ok</code></pre><figcaption>配置</figcaption></figure>'
        );
        expect(markdown).toContain('```yaml\nservices:\n  app: ok\n```');
        expect(markdown).toContain('*配置*');
    });

    it('kg-callout-card → Obsidian callout，toggle/details → faq callout', () => {
        const { markdown } = convert(
            '<div class="kg-card kg-callout-card kg-callout-card-blue"><div class="kg-callout-emoji">💡</div><div class="kg-callout-text">提示正文</div></div>' +
                '<div class="kg-card kg-toggle-card"><div class="kg-toggle-heading"><h4 class="kg-toggle-heading-text">标题</h4></div><div class="kg-toggle-content"><p>折叠内容</p></div></div>' +
                '<details title="旧详情"><p>详情正文</p></details>'
        );
        expect(markdown).toContain('> [!info] 💡\n> 提示正文');
        expect(markdown).toContain('> [!faq]- 标题\n> 折叠内容');
        expect(markdown).toContain('> [!faq]- 旧详情\n> 详情正文');
    });

    it('bookmark/ogcard/embed/video 与白名单 iframe', () => {
        const { markdown } = convert(
            '<figure class="kg-card kg-bookmark-card"><a class="kg-bookmark-container" href="https://example.com/post"><div class="kg-bookmark-title">标题</div><div class="kg-bookmark-description">描述</div><span class="kg-bookmark-author">作者</span></a></figure>' +
                '<ogcard href="https://neodb.social/movie/x"></ogcard>' +
                '<iframe src="//player.bilibili.com/player.html?aid=1"></iframe>' +
                '<figure class="kg-card kg-video-card"><video src="https://cdn.example/v.mp4" poster="https://cdn.example/p.jpg"></video></figure>'
        );
        expect(markdown).toContain('```bookmark\nurl: https://example.com/post\ntitle: 标题\ndescription: 描述\nauthor: 作者\n```');
        expect(markdown).toContain('```bookmark\nurl: https://neodb.social/movie/x\n```');
        expect(markdown).toContain('```embed\nsrc: https://player.bilibili.com/player.html?aid=1\n```');
        expect(markdown).toContain('```video\nsrc: https://cdn.example/v.mp4\nposter: https://cdn.example/p.jpg\n```');
    });

    it('非白名单 iframe / script / style / 长尾卡片保留可读 HTML 并记录清单', () => {
        const { markdown, ctx } = convert(
            '<iframe src="https://airtable.com/embed/x"></iframe>' +
                '<script>window.demo = 1</script>' +
                '<style>.x{color:red}</style>' +
                '<div class="kg-card kg-product-card"><div class="kg-product-card-title">商品</div></div>'
        );
        expect(markdown).toContain('<iframe src="https://airtable.com/embed/x"></iframe>');
        expect(markdown).toContain('<script>window.demo = 1</script>');
        expect(markdown).toContain('<style>.x{color:red}</style>');
        expect(markdown).toContain('kg-product-card');
        const types = ctx.stats.longTail.map((item: { type: string }) => item.type);
        expect(types).toEqual(expect.arrayContaining(['iframe', 'script', 'style', 'kg-product-card']));
    });

    it('cms.1900.live 站内链改相对路径，并统计附件', () => {
        const { markdown, ctx } = convert(
            '<p><a href="https://cms.1900.live/ni-hao-astro/">站内</a></p>' +
                '<figure class="kg-card kg-image-card"><img src="https://cms.1900.live/content/media/2025/06/a.mp4"></figure>',
            ['ni-hao-astro']
        );
        expect(markdown).toContain('[站内](/ni-hao-astro/)');
        expect(ctx.stats.internalLinks).toBe(1);
        expect(ctx.stats.attachments.has('https://cms.1900.live/content/media/2025/06/a.mp4')).toBe(true);
    });
});

describe('Ghost → Obsidian 迁移：脱敏', () => {
    it('替换 ghp_ 令牌为 <REDACTED> 且报告不泄露明文', () => {
        const token = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
        const text = `token: ${token}\nplain`;
        expect(scanSecrets(text)).toEqual([{ name: 'github_ghp', count: 1 }]);
        const result = redactSecrets(text);
        expect(result.text).toContain(REDACTED);
        expect(result.text).not.toContain(token);
        expect(JSON.stringify(result.replaced)).not.toContain(token);
    });
});

describe('Ghost → Obsidian 迁移：<audio> 不再被静默丢弃', () => {
    const convert = (html: string, slugs: string[] = [], attachmentMap: Record<string, string> | null = null) => {
        const ctx = createConvertContext({ slugs, attachmentMap });
        const { markdown } = convertGhostHtml(html, { ctx, slug: 'demo' });
        return { markdown, ctx };
    };

    it('带 src 的 audio 保留可读 HTML 并登记为附件', () => {
        const { markdown, ctx } = convert('<p>听歌</p><audio src="https://cms.1900.live/mp3/juicy.mp3" preload="auto"></audio>');
        expect(markdown).toContain('<audio');
        expect(markdown).toContain('https://cms.1900.live/mp3/juicy.mp3');
        expect(ctx.stats.longTail.map((item: { type: string }) => item.type)).toContain('audio');
        expect(ctx.stats.attachments.has('https://cms.1900.live/mp3/juicy.mp3')).toBe(true);
    });

    it('带附件映射时 audio src 替换为 R2 地址', () => {
        const map = { 'https://cms.1900.live/mp3/juicy.mp3': 'https://photos.996288.xyz/blog/legacy/mp3/juicy.mp3' };
        const { markdown } = convert('<audio src="https://cms.1900.live/mp3/juicy.mp3"></audio>', [], map);
        expect(markdown).toContain('https://photos.996288.xyz/blog/legacy/mp3/juicy.mp3');
        expect(markdown).not.toContain('cms.1900.live/mp3/juicy.mp3');
    });

    it('正文里当文本提到的 <audio> 还原为转义文本，不吞掉后面的文字', () => {
        const { markdown } = convert('<p>使用<audio>标签在页面添加播放器</p>');
        expect(markdown).toContain('&lt;audio&gt;');
        expect(markdown).toContain('标签在页面添加播放器');
        expect(markdown).not.toMatch(/<audio>标签/);
    });
});
