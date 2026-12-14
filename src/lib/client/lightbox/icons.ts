/**
 * 灯箱用到的线性 SVG 图标（24×24，stroke 用 currentColor）。
 *
 * 只保留实际调用的图标；宽松圆头，与主题图标风格一致。
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS: Record<string, string[]> = {
    link: ['M9.5 14.5 14.5 9.5', 'M7.8 12.2l-1.6 1.6a3.2 3.2 0 0 0 4.5 4.5l2.4-2.4', 'M16.2 11.8l1.6-1.6a3.2 3.2 0 0 0-4.5-4.5l-2.4 2.4'],
    external: ['M13 5h6v6', 'M19 5l-8 8', 'M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4'],
    info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 11v5', 'M12 7.6h.01'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    left: ['M15 5l-7 7 7 7'],
    right: ['M9 5l7 7-7 7'],
    plus: ['M12 5v14', 'M5 12h14'],
    minus: ['M5 12h14'],
    focal: ['M4 8h3l2-3h6l2 3h3v10H4z', 'M12 16a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4'],
    aperture: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 3l4.5 7.8M21 12h-9M16.5 19.8L12 12M7.5 19.8L12 12M3 12h4.5M7.5 4.2L12 12'],
    shutter: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M12 12l4-4.5', 'M12 4v2'],
    iso: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M9 9h6v6H9z'],
    camera: ['M4 8h3l2-3h6l2 3h3v10H4z', 'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7'],
    palette: ['M12 3a9 9 0 0 0 0 18h1.5a2 2 0 0 0 0-4H13a1.5 1.5 0 0 1 0-3h3a4 4 0 0 0 0-8h-1a9 9 0 0 0-3-3z', 'M7.5 9h.01M10 6.5h.01M14 6.5h.01'],
    album: ['M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z'],
    chart: ['M5 19V10', 'M12 19V5', 'M19 19v-6'],
    'panel-right': ['M4 5h16v14H4z', 'M15 5v14'],
    star: ['M12 2.7l2.85 5.78 6.38.93-4.61 4.5 1.09 6.35L12 17.26l-5.71 3 1.09-6.35-4.61-4.5 6.38-.93z']
};

export function icon(name: string, size = 18): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICONS[name] || []) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        svg.appendChild(path);
    }
    return svg;
}
