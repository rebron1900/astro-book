/// <reference path="../.astro/types.d.ts" />

declare module 'supercluster' {
    const Supercluster: new (options?: Record<string, unknown>) => {
        load(points: unknown[]): void;
        getClusters(bbox: number[], zoom: number): unknown[];
        getLeaves(clusterId: number, limit?: number): unknown[];
        /** 点开一个聚合点后应该缩放到的层级（足迹地图用） */
        getClusterExpansionZoom(clusterId: number): number;
    };
    export default Supercluster;
}

declare module '@mapbox/geojson-extent/geojson-extent' {
    const geojsonExtent: (geojson: unknown) => number[];
    export default geojsonExtent;
}

declare module 'html-parse-stringify' {
    interface AstNode {
        type?: string;
        content?: string;
        name?: string;
        children?: AstNode[];
    }
    const HTML: {
        parse(html: string): AstNode[];
        stringify(ast: AstNode[]): string;
    };
    export default HTML;
}

interface ImportMetaEnv {
    readonly GHOST_API_URL: string;
    readonly GHOST_API_KEY: string;
    readonly GHOST_API_POST_LIMIT: number;
    readonly FLUX_URL: string;
    readonly FLUX_KEY: string;
    readonly CDN_URL: string;
    readonly PUBLIC_MAP_KEY: string;
    /** photo-api 的 API Base（开发期直连 less；最终可切 /photos-api） */
    readonly PUBLIC_PHOTOS_API_BASE?: string;
    /** site-stats / Reaction 的 API Base 覆盖 */
    readonly PUBLIC_STATS_API_BASE?: string;
    readonly SITE: string;
    /** 可发布的 Memos 可见性白名单（逗号分隔），默认 PUBLIC；见 src/lib/privacy.ts */
    readonly MEMOS_PUBLISH_VISIBILITIES?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
