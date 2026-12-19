import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { spaceHtml, spaceText } from '../../src/lib/pangu';

const root = resolve(import.meta.dirname, '../..');

describe('pangu spaceText', () => {
    it('在中英文、数字之间补空格', () => {
        expect(spaceText('當你凝視著bug，bug也凝視著你')).toBe('當你凝視著 bug，bug 也凝視著你');
        expect(spaceText('使用AI工具3.5倍效率')).toBe('使用 AI 工具 3.5 倍效率');
        expect(spaceText('价格100元，OK！')).toBe('价格 100 元，OK！');
    });

    it('已经是盘古之白的文本保持不变（幂等）', () => {
        const once = spaceText('使用 AI 工具 3.5 倍效率，100 元');
        expect(spaceText(once)).toBe(once);
        expect(spaceText('')).toBe('');
        expect(spaceText('   ')).toBe('   ');
    });
});

describe('pangu spaceHtml', () => {
    it('只改文本节点，保留标签、属性、URL、实体与注释', () => {
        const html =
            '<p class="中文abc" title="标题abc" data-href="https://example.com/中文123">中文abc <a href="https://example.com/中文abc" title="中文abc">链接abc</a><!-- 中文abc -->&amp;中文123</p><img src="/中文abc.webp" alt="中文abc">';
        const result = spaceHtml(html);
        expect(result).toContain('<p class="中文abc" title="标题abc" data-href="https://example.com/中文123">');
        expect(result).toContain('<a href="https://example.com/中文abc" title="中文abc">链接 abc</a>');
        expect(result).toContain('<!-- 中文abc -->');
        expect(result).toContain('<img src="/中文abc.webp" alt="中文abc">');
        expect(result).toContain('中文 abc ');
        expect(result).toContain('&amp;中文 123');
    });

    it('跳过 pre/code/script/style/svg/kbd/textarea 与 markdown 代码', () => {
        const html =
            '<div><pre><code class="language-js">const x = 中文abc;</code></pre><code>中文abc</code><script>中文abc</script><style>.a{中文abc}</style><svg><text>中文abc</text></svg><kbd>Ctrl+中文abc</kbd><textarea>中文abc</textarea><p>正文abc</p><p>行内 `中文abc` 与 正文abc</p><p>围栏前abc\n```\n中文abc\n```\n围栏后abc</p></div>';
        const result = spaceHtml(html);
        expect(result).toContain('const x = 中文abc;');
        expect(result).toContain('<code>中文abc</code>');
        expect(result).toContain('<script>中文abc</script>');
        expect(result).toContain('<style>.a{中文abc}</style>');
        expect(result).toContain('<svg><text>中文abc</text></svg>');
        expect(result).toContain('<kbd>Ctrl+中文abc</kbd>');
        expect(result).toContain('<textarea>中文abc</textarea>');
        expect(result).toContain('<p>正文 abc</p>');
        expect(result).toContain('行内 `中文abc` 与 正文 abc');
        expect(result).toContain('围栏前 abc\n```\n中文abc\n```\n围栏后 abc');
    });

    it('文章正文：段落/标题/列表/引用/图注生效，锚点与结构不变，且幂等', () => {
        const html =
            '<h2 id="AI%E5%B7%A5%E5%85%B7">AI工具3.5倍</h2><p>用Node22跑测试。</p><ul><li>支持WebP格式</li></ul><blockquote>引用100字</blockquote><figure><img src="/a.webp" alt="中文abc"><figcaption>图注abc</figcaption></figure><pre><code>const a = 中文abc;</code></pre>';
        const once = spaceHtml(html);
        expect(once).toContain('<h2 id="AI%E5%B7%A5%E5%85%B7">AI 工具 3.5 倍</h2>');
        expect(once).toContain('<p>用 Node22 跑测试。</p>');
        expect(once).toContain('<li>支持 WebP 格式</li>');
        expect(once).toContain('<blockquote>引用 100 字</blockquote>');
        expect(once).toContain('<figcaption>图注 abc</figcaption>');
        expect(once).toContain('<img src="/a.webp" alt="中文abc">');
        expect(once).toContain('<pre><code>const a = 中文abc;</code></pre>');
        expect(spaceHtml(once)).toBe(once);
    });

    it('时间线卡片与无限滚动追加页：卡片正文生效，代码与属性不动', () => {
        const memoCard =
            '<article class="ledger-row" data-kind="memo"><div class="memo-content markdown"><p>今天用Astro7写了100行代码。</p><pre><code>npm run build</code></pre><p><a href="/photos/2026/12/中文" title="中文abc">看照片abc</a></p></div></article>';
        const postCard =
            '<article class="ledger-row" data-kind="post"><h2 class="book-title"><a href="/posts/ai-2026">AI是所有人的许愿神灯吗</a></h2><p>聊聊LLM与2026年的变化。</p></article>';
        const nextPage = `<div data-timeline-list data-next="/timeline/2/">${memoCard}${postCard}</div>`;
        const result = spaceHtml(nextPage);
        expect(result).toContain('今天用 Astro7 写了 100 行代码。');
        expect(result).toContain('<pre><code>npm run build</code></pre>');
        expect(result).toContain('<a href="/photos/2026/12/中文" title="中文abc">看照片 abc</a>');
        expect(result).toContain('<a href="/posts/ai-2026">AI 是所有人的许愿神灯吗</a>');
        expect(result).toContain('聊聊 LLM 与 2026 年的变化。');
        expect(result).toContain('data-next="/timeline/2/"');
        expect(spaceHtml(result)).toBe(result);
    });

    it('构建期接线：文章正文与时间线卡片都经过盘古处理', () => {
        const article = readFileSync(resolve(root, 'src/pages/[slug].astro'), 'utf8');
        expect(article).toContain("import { spaceHtml, spaceText } from '../lib/pangu'");
        expect(article).toContain('const articleHtml = post.html ? spaceHtml(post.html) : post.html');
        expect(article).toMatch(/content=\{articleHtml\}/);

        const memo = readFileSync(resolve(root, 'src/components/islands/LedgerMemo.astro'), 'utf8');
        expect(memo).toContain("import { spaceHtml } from '../../lib/pangu'");
        expect(memo).toContain('const spacedContent = memo.content ? spaceHtml(memo.content) : memo.content');

        const list = readFileSync(resolve(root, 'src/components/islands/List.astro'), 'utf8');
        expect(list).toContain("import { spaceText } from '../../lib/pangu'");
        expect(list).toContain('return spaceText(shown)');
        expect(list).toContain('{spaceText(entry.data.title)}');
    });
});
