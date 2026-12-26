import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    buildBrandListenCard,
    buildBrandListenEmptyCard,
    updateBrandListenProgress
} from '../../src/lib/client/music-player';

interface MockEl {
    tagName: string;
    className: string;
    textContent: string;
    src: string;
    alt: string;
    loading: string;
    decoding: string;
    dataset: Record<string, string>;
    style: {
        width: string;
        props: Record<string, string>;
        setProperty: (k: string, v: string) => void;
    };
    attrs: Record<string, string>;
    children: MockEl[];
    classList: { add: (...names: string[]) => void };
    setAttribute: (k: string, v: string) => void;
    addEventListener: () => void;
    appendChild: (c: MockEl) => MockEl;
    append: (...cs: MockEl[]) => void;
    querySelector: (sel: string) => MockEl | null;
}

function createMockElement(tag: string): MockEl {
    const el: MockEl = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        src: '',
        alt: '',
        loading: '',
        decoding: '',
        dataset: {},
        style: {
            width: '',
            props: {},
            setProperty(k: string, v: string) {
                this.props[k] = v;
            }
        },
        attrs: {},
        children: [],
        classList: {
            add(...names: string[]) {
                const parts = el.className ? el.className.split(/\s+/) : [];
                for (const n of names) if (!parts.includes(n)) parts.push(n);
                el.className = parts.join(' ');
            }
        },
        setAttribute(k: string, v: string) {
            this.attrs[k] = v;
        },
        addEventListener() {},
        appendChild(c: MockEl) {
            this.children.push(c);
            return c;
        },
        append(...cs: MockEl[]) {
            this.children.push(...cs);
        },
        querySelector(sel: string): MockEl | null {
            const cls = sel.startsWith('.') ? sel.slice(1) : sel;
            const walk = (node: MockEl): MockEl | null => {
                for (const child of node.children) {
                    if (child.className.split(/\s+/).includes(cls)) return child;
                    const found = walk(child);
                    if (found) return found;
                }
                return null;
            };
            return walk(this);
        }
    };
    return el;
}

function stubDoc() {
    vi.stubGlobal('document', {
        createElement: (tag: string) => createMockElement(tag),
        createElementNS: (_ns: string, tag: string) => createMockElement(tag)
    });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('左上角听歌状态（C1 音符循环前进 + 模糊封面浮卡）', () => {
    it('Brand.astro 与 _main.scss 实现 4 种彩色音符向左舒缓循环前进', () => {
        const brand = readFileSync('src/components/ui/Brand.astro', 'utf8');
        const mainScss = readFileSync('src/styles/_main.scss', 'utf8');

        expect(brand).toContain('brand-note-march');
        expect(brand).toContain('brand-note-track');
        expect((brand.match(/class="brand-note-unit"/g) ?? []).length).toBe(8);
        expect(brand).not.toContain('brand-music-icon');

        expect(mainScss).toContain('animation: brand-note-march-left 3.4s linear infinite');
        expect(mainScss).toContain('transform: translateX(-50%)');
        expect(mainScss).toContain('brand-note-bob');
        expect(mainScss).toContain('--brand-note-1');
        expect(mainScss).toContain('--brand-note-4');
        expect(mainScss).toContain('prefers-reduced-motion: reduce');
    });

    it('_music-mini.scss 锁死带箭头浮卡、放大模糊封面背景、52px 等高对齐与主题色进度条', () => {
        const scss = readFileSync('src/styles/blocks/_music-mini.scss', 'utf8');
        const client = readFileSync('src/lib/client/brand-listen.ts', 'utf8');
        const player = readFileSync('src/lib/client/music-player.ts', 'utf8');

        expect(client).toContain("theme: 'brand-listen'");
        // 箭头由卡片自身的 SVG 裁切路径绘制，不再使用 tippy 原生箭头
        expect(client).toContain('arrow: false');
        expect(client).toContain('alignOffset');

        expect(scss).toContain(".tippy-box[data-theme~='brand-listen']");
        expect(scss).not.toContain('.tippy-arrow::before');
        expect(scss).not.toContain('--bl-edge-mask');
        expect(scss).not.toContain('mask-composite: intersect');
        // SVG 裁切窗口：模糊封面整幅铺满同一形状（含箭头），无需渐隐补丁
        expect(scss).toContain('.bl-clipped');
        expect(scss).toContain('filter: var(--bl-shadow)');
        expect(scss).toContain('.bl-clip-svg');
        expect(scss).not.toContain('mask-image: radial-gradient');
        expect(scss).toContain('.bl-backdrop');
        expect(scss).toContain('background: var(--surface-card)');
        expect(player).toContain('createBrandListenShell');
        expect(player).toContain("clipped.className = 'bl-clipped'");
        expect(player).toContain('clipPathUnits');
        expect(player).toContain("userSpaceOnUse");
        expect(player).toContain("clipped.style.setProperty('clip-path'");
        expect(player).toContain("backdrop.className = 'bl-backdrop'");
        expect(scss).toContain('transform: scale(1.22)');
        expect(scss).toContain('filter: blur(22px) saturate(1.55)');
        expect(scss).toContain('block-size: 52px');
        expect(scss).toContain('justify-content: space-between');
        expect(scss).toContain('background: var(--color-link)');
        expect(scss).not.toContain('.c1-foot');
    });

    it('buildBrandListenCard 构建博主在听卡片，且 updateBrandListenProgress 原地更新进度与时间', () => {
        stubDoc();
        const card = buildBrandListenCard({
            title: '绿光',
            artist: '孙燕姿',
            album: '风筝',
            duration: 191,
            plays: 1,
            time: '',
            src: 'Navidrome',
            cover: 'https://example.com/cover.jpg',
            hue: 162,
            now: true,
            elapsed: 84
        }) as unknown as MockEl;

        expect(card.querySelector('.bl-who')?.children[1]?.textContent).toBe('1900 此刻正在听');
        expect(card.querySelector('.bl-src')?.children[1]?.textContent).toBe('Navidrome');
        expect(card.querySelector('.bl-bg-img')?.src).toBe('https://example.com/cover.jpg');
        expect(card.querySelector('.bl-title')?.textContent).toBe('绿光');
        expect(card.querySelector('.bl-sub')?.textContent).toBe('孙燕姿 · 风筝');
        expect(card.querySelector('.bl-bar-fill')?.style.width).toBe('44%');
        expect(card.querySelector('.bl-time')?.textContent).toBe('1:24 / 3:11');

        updateBrandListenProgress(card as unknown as HTMLElement, 120, 191);
        expect(card.querySelector('.bl-bar-fill')?.style.width).toBe('63%');
        expect(card.querySelector('.bl-time')?.textContent).toBe('2:00 / 3:11');

        const empty = buildBrandListenEmptyCard() as unknown as MockEl;
        expect(empty.querySelector('.bl-empty')?.children[0]?.textContent).toBe('1900 此刻没有在听歌');
    });
});
