import type * as MapboxGL from 'mapbox-gl';
import type { FootprintPlace } from '../../footprint';

/** 单个标点的 tooltip 补充信息（由岛从游记数据里算好传进来） */
export interface FootprintPlaceInfo {
    /** 关联游记数 */
    count: number;
    /** 最近一篇的展示日期（2026.11.02），没有游记时为 null */
    latest: string | null;
    /** 关联游记，按时间从新到旧；tooltip 里渲染成真链接 */
    articles: ReadonlyArray<{ title: string; url: string; dateLabel: string }>;
}

/** 地图视角：平面 / 3D（pitch），唯一来源在控制器里 */
export type FootprintPitchMode = 'flat' | 'tilt';

export interface FootprintMapState {
    pitchMode: FootprintPitchMode;
    /** 当前激活的标点，null 表示没有激活（卡片、地图点、气泡都从它派生） */
    activePlaceId: string | null;
}

export interface FootprintMapOptions {
    container: HTMLElement;
    token: string;
    places: readonly FootprintPlace[];
    /** 取某个标点关联的游记信息，用于地图 tooltip */
    placeInfo?: (place: FootprintPlace) => FootprintPlaceInfo;
    /** 用户点了地图上的标点 / 聚合点之外的空地 */
    onSelect?: (placeId: string | null) => void;
    /** 已激活的标点又被点了一次：打开该地点最新的游记（没有游记由页面决定什么都不做） */
    onOpenPlace?: (placeId: string) => void;
    /** 底图加载失败（token 无效、网络不通）时通知页面 */
    onError?: () => void;
    /** 底图就绪（用于清掉之前的失败提示） */
    onReady?: () => void;
    /** 视角或激活态变化：组件只用它来驱动按钮/高亮的视觉，不另存状态 */
    onStateChange?: (state: FootprintMapState) => void;
}

export interface FootprintMapController {
    /** 异步：首次调用要等 mapbox-gl 下载完（之后共用同一份） */
    start(): Promise<void>;
    destroy(): void;
    /**
     * 这个实例还能不能用。切模式时地图会被销毁重建，以下情况必须重建：
     * WebGL 上下文被回收、底图初始化抛错（start 失败）、实例已被 destroy。
     */
    isUsable(): boolean;
    resize(): void;
    /** 飞到某个地点并选中；source 区分卡片聚焦和直接点标点 */
    focusPlace(placeId: string, source?: 'card' | 'marker'): void;
    /** 缩放到全部地点；instant 用于首帧就位（不做飞行动画） */
    fitAll(options?: { instant?: boolean }): void;
    /** 按已选地名压暗标点（不删点）；空集合表示不过滤 */
    setFilter(selectedNames: ReadonlySet<string>): void;
    /** 卡片悬停时高亮一组地点 */
    highlight(placeIds: readonly string[]): void;
    clearHighlight(): void;
    /** 随机去一个没被看过的地点 */
    random(): void;
    /** 3D / 平面 切换（按钮用） */
    togglePitch(): void;
    /** 取消激活：回平面并清高亮 */
    clearActive(): void;
}

export interface FootprintPointFeature {
    type: 'Feature';
    properties: {
        placeId?: string;
        name?: string;
        cover?: string | null;
        cluster?: boolean;
        cluster_id?: number;
        point_count?: number;
    };
    geometry: {
        type: 'Point';
        coordinates: [number, number];
    };
}

/** 一个已渲染的标点实例：缩放时按 key 复用，不整片清空重建 */
export interface MarkerEntry {
    marker: MapboxGL.Marker;
    element: HTMLButtonElement;
    kind: 'place' | 'cluster';
    /** 当前经纬度：聚合点展开时直接用，不依赖 Marker.getLngLat() */
    lngLat: [number, number];
    placeId?: string;
    clusterId?: number;
    count?: number;
    leaves?: string[];
}
