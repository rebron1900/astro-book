/**
 * 管理台图标：1.5px 线性图标，未使用的路径已移除。
 */
import { For } from 'solid-js';

export const ICON_PATHS: Record<string, string[]> = {
    menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
    search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'm20 20-3.6-3.6'],
    filter: ['M4 7h16', 'M7 12h10', 'M10 17h4'],
    close: ['M6 6l12 12', 'M18 6 6 18'],
    plus: ['M12 5v14', 'M5 12h14'],
    edit: ['M4 20h4l10-10a2.83 2.83 0 0 0-4-4L4 16v4Z', 'm14 6 4 4'],
    trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
    lock: ['M6 11h12v9H6z', 'M9 11V8a3 3 0 0 1 6 0v3'],
    external: ['M14 4h6v6', 'M20 4 11 13', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
    settings: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z'],
    upload: ['M12 16V4', 'm7 9 5-5 5 5', 'M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2'],
    grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
    list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
    'sort-desc': ['M7 4v16', 'm3 16 4 4 4-4', 'M14 6h7', 'M14 12h5', 'M14 18h3'],
    'sort-asc': ['M7 20V4', 'm3 8 4-4 4 4', 'M14 6h7', 'M14 12h5', 'M14 18h3'],
    'chev-left': ['m15 6-6 6 6 6'],
    'chev-right': ['m9 6 6 6-6 6'],
    image: ['M4 5h16v14H4z', 'M4 15l4.5-4.5L14 16', 'M15 11h.01', 'm14 14 3-3 3 3'],
    refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 5v6h-6'],
    alert: ['M12 4 3 20h18L12 4Z', 'M12 10v4', 'M12 17h.01'],
    logout: ['M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3', 'M10 8l-4 4 4 4', 'M6 12h9'],
    send: ['M21 3 10.5 13.5', 'M21 3l-7 18-3.5-7.5L3 10z']
};

export function Icon(props: { name: string; size?: number }) {
    return (
        <svg
            viewBox="0 0 24 24"
            width={props.size ?? 16}
            height={props.size ?? 16}
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
        >
            <For each={ICON_PATHS[props.name] || []}>{(d) => <path d={d} />}</For>
        </svg>
    );
}
