/**
 * Emby 观看记录来源模块（模块化试点）。
 *
 * 约定（见 docs/operations/data-ingestion.md §3、§6）：
 * - 导入无副作用：不读 env、不建目录、不发请求；
 * - 只声明需要什么（meta.credentials），由执行器注入 ctx.env；
 * - 不自行写盘：封面通过 less `/cover/watch` 解析 TMDB 外链 URL，直接写进 emby.json 的 `cover` 字段；
 * - 返回 { outputs: [{ dataset: 'emby.viewing', data, complete: true }] }。
 *
 * 取数口径与原 scripts/sync-emby.mjs 保持一致：
 * - 列表接口不返回 LastPlayedDate / PlayCount，所以先挑「已看/有进度」的候选，再逐条取详情；
 * - 剧集评分/简介优先取 Series 的 CommunityRating / Overview，剧集 TMDB ID 只取 Series.ProviderIds.Tmdb；
 * - 封面不再下载到 `public/emby-cover/` 提交进仓库，统一走外链海报；429/5xx/no_key/畸形响应等查询故障优先保留旧封面，仅明确查空（ok:true 且 cover:null）写 `null`，无旧封面可保留时降级 `cover: null`；
 * - 只输出最近 90 天。
 */
const WINDOW_DAYS = 90;
const FIELDS = 'Overview,RunTimeTicks,CommunityRating,UserData,SeriesName,ParentIndexNumber,IndexNumber,ProductionYear,Genres,ImageTags,ProviderIds';
const TICKS_PER_MINUTE = 600_000_000;
export const COVER_WATCH_API = 'https://less.190102.xyz:4433/api/astro-sync-hub/cover/watch';
const TMDB_COVER_RE = /^https:\/\/image\.tmdb\.org\/t\/p\/w342\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/;

function cleanTmdbId(value) {
    const s = String(value ?? '').trim();
    return /^[0-9]{1,12}$/.test(s) ? s : '';
}

function validTmdbCover(value) {
    return typeof value === 'string' && TMDB_COVER_RE.test(value) ? value : null;
}

function normalizeTitleKey(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export const meta = {
    id: 'emby',
    optional: true, // 自建服务打盹时只告警，保留已有 emby.json
    credentials: ['EMBY_BASE_URL', 'EMBY_USER_ID', 'EMBY_API_KEY'],
    // 显式声明：即使将来改头名，跨源跳转时也会被剥掉（通用模式已覆盖，这里是双保险）
    sensitiveHeaders: ['x-emby-token'],
    optionalCredentials: [],
    datasets: ['emby.viewing'],
    datasetVersions: { 'emby.viewing': 1 },
    description: '自建 Emby 观看记录（最近 90 天）'
};

function clampPercent(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
    return Math.min(100, Math.max(0, Math.round(value)));
}

function toMinutes(ticks) {
    if (typeof ticks !== 'number' || !Number.isFinite(ticks) || ticks <= 0) return null;
    return Math.max(1, Math.round(ticks / TICKS_PER_MINUTE));
}

function episodeCode(item) {
    if (item.Type !== 'Episode') return undefined;
    if (typeof item.ParentIndexNumber !== 'number' || typeof item.IndexNumber !== 'number') return undefined;
    return `S${String(item.ParentIndexNumber).padStart(2, '0')}E${String(item.IndexNumber).padStart(2, '0')}`;
}

function movieMeta(item) {
    if (item.Type !== 'Movie') return undefined;
    const parts = [];
    if (typeof item.ProductionYear === 'number') parts.push(String(item.ProductionYear));
    const genre = item.Genres?.[0];
    if (genre) parts.push(genre);
    return parts.length ? parts.join(' · ') : undefined;
}

async function mapLimit(list, limit, worker) {
    const out = [];
    let index = 0;
    async function run() {
        while (index < list.length) {
            const i = index++;
            out[i] = await worker(list[i], i);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, list.length) }, run));
    return out;
}

export async function collect(ctx) {
    const base = String(ctx.env.EMBY_BASE_URL || '').replace(/\/+$/, '');
    const userId = String(ctx.env.EMBY_USER_ID || '');
    const key = String(ctx.env.EMBY_API_KEY || '');
    const headers = { 'X-Emby-Token': key, Accept: 'application/json' };

    const get = (urlPath) => ctx.fetchJson(`${base}${urlPath}`, { headers }, 20000);

    // 全量列表只用来拿候选 Id；观看时间必须逐条取详情。
    const list = await get(
        `/Users/${encodeURIComponent(userId)}/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=${encodeURIComponent(FIELDS)}&SortBy=DatePlayed&SortOrder=Descending&ImageTypeLimit=0`
    );
    const candidates = (list.Items || []).filter((item) => item.UserData?.Played || item.UserData?.PlaybackPositionTicks);
    const ids = [...new Set(candidates.map((item) => item.Id))];
    ctx.log(`[emby] 候选 ${ids.length} 条，逐条取观看时间…`);

    const cutoff = Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const details = (
        await mapLimit(ids, 6, async (id) => {
            try {
                return await get(`/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(id)}`);
            } catch (error) {
                ctx.log.warn(`[emby] 详情失败 ${String(id).slice(0, 8)}…: ${error.message}`);
                return null;
            }
        })
    ).filter(Boolean);

    const recent = details.filter((item) => {
        const playedAt = item.UserData?.LastPlayedDate ? new Date(item.UserData.LastPlayedDate).getTime() : NaN;
        return Number.isFinite(playedAt) && playedAt >= cutoff;
    });
    if (!recent.length) {
        ctx.log('[emby] 最近窗口内没有观看记录');
        return { outputs: [{ dataset: 'emby.viewing', data: [], complete: true }] };
    }

    // 剧的评分/简介：分集常常没有，统一按 SeriesId 补一次。
    const seriesIds = [...new Set(recent.filter((item) => item.Type === 'Episode' && item.SeriesId).map((item) => String(item.SeriesId)))];
    const seriesMeta = new Map();
    if (seriesIds.length) {
        const meta = await get(`/Users/${encodeURIComponent(userId)}/Items?Ids=${encodeURIComponent(seriesIds.join(','))}&Fields=Overview,CommunityRating,ProviderIds`);
        for (const item of meta.Items || []) {
            seriesMeta.set(String(item.Id), {
                rating: typeof item.CommunityRating === 'number' ? item.CommunityRating : null,
                overview: item.Overview?.trim() || null,
                tmdbId: cleanTmdbId(item.ProviderIds?.Tmdb)
            });
        }
    }

    // 外链封面：电影用 tmdbId（或片名+年份），剧集用 Series 的 tmdbId（或剧名）查 less /cover/watch。
    // 绝不把单集 item.ProviderIds.Tmdb 当成剧集 TMDB ID。同一部片/同一部剧只查一次。
    const jobKeyOf = (item, series) => {
        if (item.Type === 'Episode') {
            return `tv:${item.SeriesId || series?.tmdbId || item.SeriesName || item.Name}`;
        }
        const movieTmdb = cleanTmdbId(item.ProviderIds?.Tmdb);
        return `movie:${movieTmdb || item.Id}`;
    };
    const prevRaw = typeof ctx.previous === 'function' ? ctx.previous('emby.viewing') : null;
    const prevList = Array.isArray(prevRaw) ? prevRaw : Array.isArray(prevRaw?.data) ? prevRaw.data : [];
    const prevCoverById = new Map();
    const prevCoverByTitle = new Map();
    for (const p of prevList) {
        const cover = validTmdbCover(p?.cover);
        if (!cover) continue;
        const kind = p.type === 'episode' ? 'tv' : 'movie';
        if (p.id !== undefined && p.id !== null) prevCoverById.set(`${kind}:${p.id}`, cover);
        const tKey = `${kind}:${normalizeTitleKey(p.title)}`;
        if (!prevCoverByTitle.has(tKey)) prevCoverByTitle.set(tKey, cover);
    }
    const previousCoverOf = (item) => {
        const kind = item.Type === 'Episode' ? 'tv' : 'movie';
        const byId = prevCoverById.get(`${kind}:${item.Id}`);
        if (byId) return byId;
        const title = item.Type === 'Episode' ? item.SeriesName || item.Name : item.Name;
        return prevCoverByTitle.get(`${kind}:${normalizeTitleKey(title)}`) || null;
    };

    const jobs = new Map();
    for (const item of recent) {
        const seriesId = item.SeriesId ? String(item.SeriesId) : null;
        const series = seriesId ? seriesMeta.get(seriesId) : null;
        const key = jobKeyOf(item, series);
        if (jobs.has(key)) continue;
        if (item.Type === 'Episode') {
            jobs.set(key, {
                title: String(item.SeriesName || item.Name || '').slice(0, 160),
                type: 'tv',
                previousCover: previousCoverOf(item),
                ...(series?.tmdbId ? { tmdbId: series.tmdbId } : {})
            });
        } else {
            const movieTmdb = cleanTmdbId(item.ProviderIds?.Tmdb);
            jobs.set(key, {
                title: String(item.Name || '').slice(0, 160),
                type: 'movie',
                previousCover: previousCoverOf(item),
                ...(movieTmdb ? { tmdbId: movieTmdb } : {}),
                ...(typeof item.ProductionYear === 'number' ? { year: item.ProductionYear } : {})
            });
        }
    }

    const coverByJobKey = new Map();
    let noKeySeen = false;
    let keptOldCount = 0;
    await mapLimit([...jobs.entries()], 4, async ([key, job]) => {
        try {
            const qs = new URLSearchParams({ type: job.type });
            if (job.tmdbId) qs.set('tmdbId', job.tmdbId);
            if (job.title) qs.set('title', job.title);
            if (job.year) qs.set('year', String(job.year));
            const json = await ctx.fetchJson(`${COVER_WATCH_API}?${qs.toString()}`, { headers: { Accept: 'application/json' } }, 10000);
            if (json?.error === 'no_key') noKeySeen = true;
            // 仅 ok === true 且无 error 视为有效响应（含明确查空 cover:null）；
            // no_key、带 error、畸形 200 {} / null 等一律视为异常并优先保留旧封面。
            if (!json || json.ok !== true || json.error) {
                coverByJobKey.set(key, job.previousCover || null);
                if (job.previousCover) keptOldCount += 1;
                return;
            }
            coverByJobKey.set(key, validTmdbCover(json.cover));
        } catch (error) {
            // 429/5xx/超时/网络异常不覆盖已有好封面；没有旧封面可保留时才落 null。
            coverByJobKey.set(key, job.previousCover || null);
            if (job.previousCover) keptOldCount += 1;
            ctx.log.warn(`[emby] 外链封面查询失败（${job.previousCover ? '保留旧封面' : '无旧封面可保留'}）：${String(error?.message || error).slice(0, 120)}`);
        }
    });
    if (noKeySeen) {
        ctx.log.warn('[emby] less /cover/watch 提示 no_key：请在 less 的 astro-sync-hub 环境变量配置 TMDB_READ_TOKEN 或 TMDB_API_KEY；无旧封面的记录降级为 null。');
    }

    const entries = recent.map((item) => {
        const played = Boolean(item.UserData?.Played);
        const lastPlayedAt = item.UserData?.LastPlayedDate ? new Date(item.UserData.LastPlayedDate).getTime() : null;
        const seriesId = item.SeriesId ? String(item.SeriesId) : null;
        const series = seriesId ? seriesMeta.get(seriesId) : null;
        const jobKey = jobKeyOf(item, series);
        return {
            id: String(item.Id),
            type: item.Type === 'Episode' ? 'episode' : 'movie',
            title: item.Type === 'Episode' ? item.SeriesName || item.Name : item.Name,
            episodeCode: episodeCode(item),
            episodeTitle: item.Type === 'Episode' ? item.Name : undefined,
            meta: movieMeta(item),
            overview: item.Overview?.trim() || undefined,
            minutes: toMinutes(item.RunTimeTicks),
            rating: typeof item.CommunityRating === 'number' ? item.CommunityRating : null,
            seriesRating: series?.rating ?? null,
            seriesOverview: series?.overview ?? null,
            played,
            playedPercent: played ? 100 : clampPercent(item.UserData?.PlayedPercentage),
            lastPlayedAt,
            imageTag: item.ImageTags?.Primary,
            cover: coverByJobKey.get(jobKey) || null
        };
    });

    entries.sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0));
    const hitCount = [...coverByJobKey.values()].filter(Boolean).length;
    ctx.log(`[emby] 最近 ${WINDOW_DAYS} 天 ${entries.length} 条，外链封面命中 ${hitCount}/${jobs.size}${keptOldCount ? `，异常保留旧封面 ${keptOldCount} 个` : ''}`);
    return { outputs: [{ dataset: 'emby.viewing', data: entries, complete: true }] };
}
