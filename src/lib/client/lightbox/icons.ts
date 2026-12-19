/**
 * 灯箱用到的线性 SVG 图标（24×24，对齐 @lucide/astro 矢量节点）。
 *
 * 统一使用 Lucide 路径与几何元素，保证灯箱与照片信息栏、底部 Dock 视觉一致。
 */
import { LIVE_PHOTO_ICON_PATH } from '../../photos/live-icon';

const SVG_NS = 'http://www.w3.org/2000/svg';

type IconNode = [tag: string, attrs: Record<string, string>];

const ICONS: Record<string, IconNode[]> = {
    link: [
        ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
        ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }]
    ],
    share: [
        ['path', { d: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8' }],
        ['polyline', { points: '16 6 12 2 8 6' }],
        ['line', { x1: '12', x2: '12', y1: '2', y2: '15' }]
    ],
    external: [
        ['path', { d: 'M15 3h6v6' }],
        ['path', { d: 'M10 14 21 3' }],
        ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }]
    ],
    info: [
        ['circle', { cx: '12', cy: '12', r: '10' }],
        ['path', { d: 'M12 16v-4' }],
        ['path', { d: 'M12 8h.01' }]
    ],
    close: [
        ['path', { d: 'M18 6 6 18' }],
        ['path', { d: 'm6 6 12 12' }]
    ],
    left: [['path', { d: 'm15 18-6-6 6-6' }]],
    right: [['path', { d: 'm9 18 6-6-6-6' }]],
    plus: [
        ['path', { d: 'M5 12h14' }],
        ['path', { d: 'M12 5v14' }]
    ],
    minus: [['path', { d: 'M5 12h14' }]],
    focal: [
        ['circle', { cx: '12', cy: '12', r: '3' }],
        ['path', { d: 'M3 7V5a2 2 0 0 1 2-2h2' }],
        ['path', { d: 'M17 3h2a2 2 0 0 1 2 2v2' }],
        ['path', { d: 'M21 17v2a2 2 0 0 1-2 2h-2' }],
        ['path', { d: 'M7 21H5a2 2 0 0 1-2-2v-2' }]
    ],
    aperture: [
        ['circle', { cx: '12', cy: '12', r: '10' }],
        ['path', { d: 'm14.31 8 5.74 9.94' }],
        ['path', { d: 'M9.69 8h11.48' }],
        ['path', { d: 'm7.38 12 5.74-9.94' }],
        ['path', { d: 'M9.69 16 3.95 6.06' }],
        ['path', { d: 'M14.31 16H2.83' }],
        ['path', { d: 'm16.62 12-5.74 9.94' }]
    ],
    shutter: [
        ['line', { x1: '10', x2: '14', y1: '2', y2: '2' }],
        ['line', { x1: '12', x2: '15', y1: '14', y2: '11' }],
        ['circle', { cx: '12', cy: '14', r: '8' }]
    ],
    iso: [
        ['path', { d: 'm12 14 4-4' }],
        ['path', { d: 'M3.34 19a10 10 0 1 1 17.32 0' }]
    ],
    camera: [
        ['path', { d: 'M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z' }],
        ['circle', { cx: '12', cy: '13', r: '3' }]
    ],
    palette: [
        ['path', { d: 'M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z' }],
        ['circle', { cx: '13.5', cy: '6.5', r: '.5', fill: 'currentColor' }],
        ['circle', { cx: '17.5', cy: '10.5', r: '.5', fill: 'currentColor' }],
        ['circle', { cx: '6.5', cy: '12.5', r: '.5', fill: 'currentColor' }],
        ['circle', { cx: '8.5', cy: '7.5', r: '.5', fill: 'currentColor' }]
    ],
    album: [
        ['path', { d: 'm22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16' }],
        ['path', { d: 'M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2' }],
        ['circle', { cx: '13', cy: '7', r: '1', fill: 'currentColor' }],
        ['rect', { x: '8', y: '2', width: '14', height: '14', rx: '2' }]
    ],
    tags: [
        ['path', { d: 'M13.172 2a2 2 0 0 1 1.414.586l6.71 6.71a2.4 2.4 0 0 1 0 3.408l-4.592 4.592a2.4 2.4 0 0 1-3.408 0l-6.71-6.71A2 2 0 0 1 6 9.172V3a1 1 0 0 1 1-1z' }],
        ['path', { d: 'M2 7v6.172a2 2 0 0 0 .586 1.414l6.71 6.71a2.4 2.4 0 0 0 3.191.193' }],
        ['circle', { cx: '10.5', cy: '6.5', r: '.5', fill: 'currentColor' }]
    ],
    chart: [
        ['path', { d: 'M3 3v16a2 2 0 0 0 2 2h16' }],
        ['path', { d: 'M18 17V9' }],
        ['path', { d: 'M13 17V5' }],
        ['path', { d: 'M8 17v-3' }]
    ],
    // 原项目（Afilmory）同款实况图标：MingCute live-photo-line
    live: [
        ['path', { d: LIVE_PHOTO_ICON_PATH, fill: 'currentColor', stroke: 'none' }]
    ],
    'panel-right': [
        ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }],
        ['path', { d: 'M15 3v18' }]
    ],
    star: [
        ['path', { d: 'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z' }]
    ]
};

export function icon(name: string, size = 18): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of ICONS[name] || []) {
        const node = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        svg.appendChild(node);
    }
    return svg;
}
