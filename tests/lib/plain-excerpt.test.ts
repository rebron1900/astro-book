import { describe, expect, it } from 'vitest';
import { deriveExcerpt, parseNoteFile, plainExcerptText as syncPlain } from '../../scripts/lib/blog-sync.mjs';
import { plainExcerpt, plainExcerptText } from '../../src/lib/plain-excerpt';

const REAL_LIKE_MD = `### 卡片插入

\`\`\`card
kind: post
id: aishi-suo-you-ren-de-xu-yuan-shen-deng-ma
\`\`\`

### 插入折叠、提示块

> [!faq]- 测试折叠标题
> 这是折叠内容。

> [!info] 提示
> 在这里写提示内容。

\`\`\`bookmark
url: https://example.com
title: 书签标题
\`\`\`

![[leiduomanying.jpg]] 照片形式插入，看 [[徒步/川西.md|川西相册]] 与 **重点**、\`inline code\`、==高亮== 和 [外链](https://1900.live)。`;

describe('Markdown 简介纯文本清洗', () => {
    it('callout [!faq]/[!info] 标记、短代码参数块、图片嵌入、wiki/普通链接语法不进简介', () => {
        const text = syncPlain(REAL_LIKE_MD);
        expect(text).toBe(
            '卡片插入 插入折叠、提示块 测试折叠标题 这是折叠内容。 提示 在这里写提示内容。 照片形式插入，看 川西相册 与 重点、inline code、高亮 和 外链。'
        );
        for (const bad of ['[!', '```', 'kind:', 'url:', '!', '**', '==', '](', 'data-']) {
            expect(text).not.toContain(bad);
        }
    });

    it('已被拍平成单行的摘要里的 [!faq]、HTML 标签与实体也会被前端兜底清掉', () => {
        const flat = '<p>卡片插入 [!faq] 测试折叠标题 <strong>正文</strong> &amp; 提示 &nbsp;普通[方括号]</p>';
        expect(plainExcerpt(flat)).toBe('卡片插入 测试折叠标题 正文 & 提示 普通[方括号]');
    });

    it('同步端 plainExcerptText 与前端 plainExcerptText 输出完全一致', () => {
        const samples = [
            REAL_LIKE_MD,
            '<p>卡片插入 [!faq] 测试折叠标题 [info] 普通方括号保留 &amp; 字符</p>',
            '~~~photos\nalbum: jieqi\n~~~\n\n1. 第一项\n2. 第二项\n\n- 列表 A\n- 列表 B',
            '---\ntitle: X\n---\n# 标题\n\n[[目录/笔记.md#小节|显示名]] / [[目录/另一篇.md]] / [[第三篇]]',
            '%%私密批注%% 正文 <!-- 注释 --> 文本 `code`',
            ''
        ];
        for (const sample of samples) {
            expect(plainExcerptText(sample)).toBe(syncPlain(sample));
        }
    });

    it('frontmatter 手写 excerpt/description 里的 Markdown 格式同样会被清理', () => {
        const parsed = parseNoteFile(
            '---\nslug: t1\ntitle: T\nexcerpt: "**加粗**简介 [链接](https://a.test) 与 `code`"\n---\n正文',
            { filePath: 't1.md' }
        );
        expect(parsed.post.excerpt).toBe('加粗简介 链接 与 code');
    });

    it('长文本按 maxLength 截断补省略号，短文本不截断', () => {
        expect(plainExcerpt('一二三四五', 4)).toBe('一二三四…');
        expect(plainExcerpt('短文', 4)).toBe('短文');
        expect(deriveExcerpt('一二三四五六七八九十'.repeat(10), 20).length).toBe(21);
    });
});
