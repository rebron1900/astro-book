import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import data from '../../src/lib/animate-icons/data.json';
import render from '../../src/lib/animate-icons/render.json';

/**
 * 图标动效的生成产物（scripts/build-anim-icons.mjs → render.json / animate-icons.css）。
 *
 * 这里钉住的是图标「不动」的那个坑：生成时如果像以前那样把 SVG 树拍平，
 * 动画挂在包裹用的 <g> 上就变成了「给一个空组做动画」——
 * door-open（左邻右舍）、package（归档）、tags 三个图标的唯一动画节点正好是这种 <g>，
 * 于是它们看着完全静止，而别人以为它们「换成了动效图标」。
 */

type RawNode = { tag: string; children?: RawNode[] };
type RenderedNode = { tag: string; cls: string; children?: RenderedNode[] };

const icons = data as unknown as Record<string, { name: string; children: RawNode[] }>;
const rendered = render as unknown as Record<string, { name: string; html: string; nodes: RenderedNode[] }>;

const rawShape = (nodes: RawNode[] = []): unknown =>
    nodes.map((node) => ({ tag: node.tag, children: rawShape(node.children) }));

const renderedShape = (nodes: RenderedNode[] = []): unknown =>
    nodes.map((node) => ({ tag: node.tag, children: renderedShape(node.children) }));

describe('图标动效的生成产物', () => {
    it('每个图标都有生成结果', () => {
        for (const icon of Object.values(icons)) {
            expect(rendered[icon.name], icon.name).toBeTruthy();
        }
    });

    it('SVG 的嵌套结构原样保留（包裹用的 <g> 不能变空）', () => {
        for (const icon of Object.values(icons)) {
            expect(renderedShape(rendered[icon.name].nodes), icon.name).toEqual(rawShape(icon.children));
        }
    });

    it('生成的标记里没有空的 <g>', () => {
        for (const icon of Object.values(icons)) {
            expect(rendered[icon.name].html, icon.name).not.toMatch(/<g [^>]*><\/g>/);
        }
    });

    it('动画挂在哪个节点上，那个节点就真的带着它的子节点', () => {
        // 三个单节点动效的图标：动效全在包裹组上，组里必须装着图形
        for (const name of ['door-open', 'package', 'tags']) {
            const first = rendered[name].nodes[0];
            const group = first.tag === 'g' ? first : rendered[name].nodes.find((node) => node.tag === 'g');
            expect(group, name).toBeTruthy();
            expect(group?.children?.length ?? 0, name).toBeGreaterThan(0);
        }
    });

    it('每个动画节点在 CSS 里都有对应的触发规则', () => {
        const css = readFileSync('src/styles/animate-icons.css', 'utf8');
        for (const name of ['door-open', 'package', 'tags', 'house-heart', 'palette']) {
            expect(css, name).toContain(`.anim-icon[data-anim="${name}"] .ai`);
        }
    });

    it('体积预算与 prefers-reduced-motion 约束不回退', () => {
        const css = readFileSync('src/styles/animate-icons.css', 'utf8');
        // P2 关键帧抽稀后从约 72KB 压到约 43.7KB；预算设 50KB 防回退
        expect(Buffer.byteLength(css)).toBeLessThan(50 * 1024);
        expect(css).toContain('@media (prefers-reduced-motion: no-preference)');
        expect(css).not.toContain('.anim-icon:hover');
    });
});
