#!/usr/bin/env node
/**
 * 把 @animateicons 的图标数据编译成「静态 SVG + CSS keyframes」。
 *
 * 为什么不用官方运行时：官方 `@animateicons/vanilla` 会带进约 25KB(gzip) 的 motion 运行时，
 * 而站内现在整页 JS 只有 15KB 左右。它每个图标的动画数据本身是纯声明式的
 * （transform / opacity / stroke-dashoffset + duration/delay/times/ease），完全可以
 * 构建期烘成 CSS 关键帧，运行时 0 JS。
 *
 * 输入：src/lib/animate-icons/data.json（从 @animateicons/vanilla 逐图标抽出来的原数据，已 vendored）
 * 输出：
 *   - src/lib/animate-icons/render.json  渲染用（每节点的 tag/attrs/静态 style/class）
 *   - src/styles/animate-icons.css       关键帧 + 触发选择器
 *
 * 采样策略：每个节点把它自己的所有属性按各自的 delay/duration/times/ease 解开，
 * 在统一时间轴（该节点最长那条）上均匀采样 36 帧，CSS 用 linear 连接。
 * 这样能正确处理「同一节点上 strokeDashoffset 0.5s、opacity 0.25s」这类不同步属性，
 * 也不需要依赖 CSS 无法表达的 per-property 缓动。
 * 体积优化：在 36 帧均匀采样结果上做 Douglas-Peucker 折线抽稀（各属性误差容差
 * 换算成像素位移均 <0.1px），合并各轨道保留帧索引后输出，帧间仍用 CSS linear
 * 连接，视觉与固定 36 帧一致但去掉大量近乎共线的冗余关键帧。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'src/lib/animate-icons/data.json');
const RENDER = path.join(ROOT, 'src/lib/animate-icons/render.json');
const CSS = path.join(ROOT, 'src/styles/animate-icons.css');

/** 触发点：行 hover / 键盘聚焦；窄屏抽屉打开时播一次（触屏没有 hover） */
const TRIGGERS = [
    // 播放由 src/lib/client/anim-icons.ts 控制：指针进入 / 聚焦 / 触屏按下时给宿主挂 .is-animating，
    // 播完由脚本摘掉。CSS 只认这个类，所以鼠标移出去动画也会播完。
    (sel) => `.is-animating ${sel}`,
    // 窄屏抽屉打开时整栏播一次（纯 CSS，不开就恢复）
    (sel) => `#menu-control:checked ~ main ${sel}`
];

const EASE = {
    linear: [0, 0, 1, 1],
    ease: [0.25, 0.1, 0.25, 1],
    easeIn: [0.42, 0, 1, 1],
    easeOut: [0, 0, 0.58, 1],
    easeInOut: [0.42, 0, 0.58, 1],
    circIn: [0.55, 0, 1, 0.45],
    circOut: [0, 0.55, 0.45, 1],
    backIn: [0.36, 0, 0.66, -0.56],
    backOut: [0.34, 1.56, 0.64, 1],
    anticipate: [0.36, 0, 0.66, -0.56]
};

const TRANSFORM_KEYS = new Set(['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotate']);
const escapeAttr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function cubicBezier([x1, y1, x2, y2]) {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;
    const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
    const sampleY = (t) => ((ay * t + by) * t + cy) * t;
    const solveX = (x) => {
        let lo = 0;
        let hi = 1;
        let t = x;
        for (let i = 0; i < 24; i += 1) {
            const current = sampleX(t);
            if (Math.abs(current - x) < 1e-5) return t;
            if (current < x) lo = t;
            else hi = t;
            t = (lo + hi) / 2;
        }
        return t;
    };
    return (x) => sampleY(solveX(Math.min(1, Math.max(0, x))));
}

function pickTransition(transition, prop) {
    if (!transition) return {};
    if (transition[prop] && typeof transition[prop] === 'object') return transition[prop];
    return transition;
}

/** 单个属性在进度 u(0..1) 时的值；times 把 u 映射到多段缓动上 */
function valueAt(track, u) {
    const { values, times, ease } = track;
    if (values.length === 1) return values[0];
    if (u <= times[0]) return values[0];
    if (u >= times[times.length - 1]) return values[values.length - 1];
    let i = 0;
    while (i < times.length - 2 && u > times[i + 1]) i += 1;
    const span = times[i + 1] - times[i] || 1;
    const local = (u - times[i]) / span;
    const eased = ease(local);
    return values[i] + (values[i + 1] - values[i]) * eased;
}

const round = (n) => Math.round(n * 1000) / 1000;

/** 各属性的线性插值偏差容差（单位换算后均对应 <0.1px 的视觉位移）。 */
const PROP_TOLERANCE = {
    x: 0.03,
    y: 0.03,
    rotate: 0.15,
    scale: 0.004,
    scaleX: 0.004,
    scaleY: 0.004,
    opacity: 0.004,
    strokeDashoffset: 0.08
};

/**
 * 在百分比时间轴 pct[i]（严格递增）上抽稀索引：保留 0 与末帧，递归去掉
 * 与弦线偏差不超过 tolerance 的中间点。保留点处值与原采样完全一致。
 */
function simplifyIndices(pct, values, tolerance) {
    const keep = new Uint8Array(values.length);
    keep[0] = 1;
    keep[values.length - 1] = 1;
    const visit = (start, end) => {
        if (end - start <= 1) return;
        const span = pct[end] - pct[start] || 1;
        const delta = values[end] - values[start];
        let maxDev = 0;
        let maxIdx = -1;
        for (let i = start + 1; i < end; i += 1) {
            const u = (pct[i] - pct[start]) / span;
            const dev = Math.abs(values[i] - (values[start] + delta * u));
            if (dev > maxDev) {
                maxDev = dev;
                maxIdx = i;
            }
        }
        if (maxIdx > 0 && maxDev > tolerance) {
            keep[maxIdx] = 1;
            visit(start, maxIdx);
            visit(maxIdx, end);
        }
    };
    visit(0, values.length - 1);
    return keep;
}

function transformOf(values) {
    const scale = values.scale ?? 1;
    const sx = scale * (values.scaleX ?? 1);
    const sy = scale * (values.scaleY ?? 1);
    const parts = [];
    const x = values.x ?? 0;
    const y = values.y ?? 0;
    if (x || y) parts.push(`translate(${round(x)}px, ${round(y)}px)`);
    if (values.rotate) parts.push(`rotate(${round(values.rotate)}deg)`);
    if (sx !== 1 || sy !== 1) parts.push(`scale(${round(sx)}, ${round(sy)})`);
    return parts.length ? parts.join(' ') : 'none';
}

/**
 * 按「先序遍历」给每个节点编号（ai0、ai1…），但保留原来的嵌套关系。
 * 以前这里把整棵树拍平了，于是动画挂在包裹用的 <g> 上就变成了「给一个空组做动画」——
 * door-open / package / tags 这三个图标唯一的动画节点正是这种 <g>，所以看着完全不动。
 * 编号不变，CSS 选择器（.aiN）就不用改。
 */
function collectNodes(nodes, out = []) {
    for (const node of nodes ?? []) {
        out.push(node);
        if (node.children) collectNodes(node.children, out);
    }
    return out;
}

function renderNodes(nodes) {
    return nodes
        .map((node) => {
            const attrs = Object.entries(node.attrs ?? {})
                .map(([key, value]) => `${key}="${escapeAttr(value)}"`)
                .join(' ');
            const style = node.style ? ` style="${node.style}"` : '';
            const kids = node.children ? renderNodes(node.children) : '';
            return `<${node.tag} class="${node.cls}"${attrs ? ' ' + attrs : ''}${style}>${kids}</${node.tag}>`;
        })
        .join('');
}

function baseStyle(node) {
    const normal = node.normal ?? {};
    const decl = [];
    const hasTransform = Object.keys(normal).some((k) => TRANSFORM_KEYS.has(k));
    if (hasTransform) {
        decl.push(`transform:${transformOf(normal)}`);
        decl.push('transform-box:view-box');
    }
    if (node.style?.originX || node.style?.originY) {
        decl.push(`transform-origin:${node.style.originX ?? '50%'} ${node.style.originY ?? '50%'}`);
    }
    if ('opacity' in normal) decl.push(`opacity:${round(normal.opacity)}`);
    if ('strokeDashoffset' in normal) decl.push(`stroke-dashoffset:${round(normal.strokeDashoffset)}`);
    return decl.join(';');
}

const keyframeBlocks = [];
const triggerRules = [];
const renderIcons = {};

const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
let nodeCount = 0;
let sampleCount = 0;

for (const [iconName, icon] of Object.entries(data)) {
    const kebab = icon.name;
    const keyframes = [];
    let serial = 0;

    const buildTree = (nodes) =>
        (nodes ?? []).map((node) => {
            const index = serial++;
            const cls = `ai${index}`;
            const out = {
                tag: node.tag,
                attrs: node.attrs ?? {},
                style: baseStyle(node),
                cls
            };
            const kids = buildTree(node.children);
            if (kids.length) out.children = kids;

            const animatedProps = Object.keys(node.animate ?? {}).filter((k) => k !== 'transition');
            if (animatedProps.length === 0) return out;
            nodeCount += 1;

        const normal = node.normal ?? {};
        const tracks = animatedProps.map((prop) => {
            const values = node.animate[prop];
            const tr = pickTransition(node.animate.transition, prop);
            const duration = tr.duration ?? 0.3;
            const delay = tr.delay ?? 0;
            const times = tr.times ?? values.map((_, i) => i / Math.max(1, values.length - 1));
            return { prop, values, times, duration, delay, ease: cubicBezier(EASE[tr.ease] ?? EASE.easeInOut) };
        });
        const total = Math.max(...tracks.map((t) => t.delay + t.duration));
        const steps = 36;
        const pct = Array.from({ length: steps + 1 }, (_, i) => (i === steps ? 100 : Math.round((i / steps) * 1000) / 10));
        const sampleValues = [];
        for (let i = 0; i <= steps; i += 1) {
            const t = (i / steps) * total;
            const values = { ...normal };
            for (const track of tracks) {
                const u = t <= track.delay ? 0 : t >= track.delay + track.duration ? 1 : (t - track.delay) / track.duration;
                values[track.prop] = valueAt(track, u);
            }
            sampleValues.push(values);
            sampleCount += 1;
        }
        const kept = new Uint8Array(steps + 1);
        kept[0] = 1;
        kept[steps] = 1;
        for (const track of tracks) {
            const propValues = sampleValues.map((v) => Number(v[track.prop] ?? 0));
            const keep = simplifyIndices(pct, propValues, PROP_TOLERANCE[track.prop] ?? 0.01);
            keep.forEach((flag, i) => {
                if (flag) kept[i] = 1;
            });
        }
        const frames = [];
        for (let i = 0; i <= steps; i += 1) {
            if (!kept[i]) continue;
            const values = sampleValues[i];
            const decl = [];
            if (tracks.some((t) => TRANSFORM_KEYS.has(t.prop))) decl.push(`transform:${transformOf(values)}`);
            if (tracks.some((t) => t.prop === 'opacity')) decl.push(`opacity:${round(values.opacity ?? 1)}`);
            if (tracks.some((t) => t.prop === 'strokeDashoffset')) decl.push(`stroke-dashoffset:${round(values.strokeDashoffset ?? 0)}`);
            frames.push(`${pct[i]}%{${decl.join(';')}}`);
        }
            keyframes.push({ index, cls, name: `ai-${kebab}-${index}`, duration: total, frames });
            return out;
        });

    const rendered = buildTree(icon.children);

    renderIcons[kebab] = {
        name: kebab,
        svgAttrs: icon.attrs,
        nodes: rendered,
        html: renderNodes(rendered)
    };

    if (keyframes.length) {
        keyframeBlocks.push(...keyframes.map((k) => `@keyframes ${k.name}{${k.frames.join('')}}`));
        for (const k of keyframes) {
            const selector = TRIGGERS.map((trig) => trig(`.anim-icon[data-anim="${kebab}"] .${k.cls}`)).join(',\n');
            triggerRules.push(`${selector} {\n    animation: ${k.name} ${round(k.duration)}s linear both;\n}`);
        }
    }
}

const header = `/* 自动生成，勿手改：node scripts/build-anim-icons.mjs
   数据来源：src/lib/animate-icons/data.json（从 @animateicons/vanilla 抽取的图标动画数据，MIT）
   运行时 0 JS：每个节点的动画都烘成了 CSS 关键帧。 */`;

const css = [
    header,
    '',
    '.anim-icon {',
    '    overflow: visible;',
    '}',
    '',
    ...keyframeBlocks,
    '',
    '@media (prefers-reduced-motion: no-preference) {',
    ...triggerRules.join('\n\n').split('\n').map((line) => (line ? `    ${line}` : line)),
    '}',
    ''
].join('\n');

const markup = {};
for (const [, icon] of Object.entries(renderIcons)) {
    const attrs = Object.entries(icon.svgAttrs).map(([k, v]) => `${k}="${escapeAttr(v)}"`).join(' ');
    markup[icon.name] = `<svg ${attrs} width="24" height="24" class="lucide lucide-${icon.name} anim-icon" data-anim="${icon.name}" aria-hidden="true">${icon.html}</svg>`;
}
const markupTs = `/* 自动生成，勿手改：node scripts/build-anim-icons.mjs\n   给 Solid 组件用的同一份 SVG 标记（innerHTML 注入），和 AnimatedIcon.astro 输出一致。 */\nexport const animIconMarkup: Record<string, string> = ${JSON.stringify(markup, null, 4)};\n`;
fs.writeFileSync(path.join(ROOT, 'src/lib/animate-icons/markup.ts'), markupTs);

fs.writeFileSync(RENDER, JSON.stringify(renderIcons, null, 1) + '\n');
fs.writeFileSync(CSS, css);
console.log(
    `anim-icons: ${Object.keys(data).length} icons, ${nodeCount} animated nodes, ${sampleCount} samples, css ${(css.length / 1024).toFixed(1)}KB`
);
