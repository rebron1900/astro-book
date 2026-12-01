/**
 * intervals.icu 运动记录 → src/data/activities.json（运动页 / 时间线）。
 *
 * 迁移自 scripts/sync-data.mjs 的 syncIntervals / fetchIntervalsMap，行为逐行保留：
 * 按自然年窗口全量拉活动（limit=500，按 id 去重；某窗口拉满 500 条时二分窗口重拉，避免静默截断）、
 * 轨迹用上一版 activities.json 做增量缓存（SYNC_FULL 全重拉）、空结果拒写、
 * 单条 /map 失败只计数、ROUTE_CONCURRENCY 并发与上游节流不变，输出按 start_date_local 升序。
 * 映射与排序仍在 src/lib/intervals.ts（未改）。
 */
import { applyRouteCache, pendingRouteIds, polylineFromMap, sortActivities, toActivity, yearWindows } from '../../../src/lib/intervals.ts';

const INTERVALS_BASE = 'https://intervals.icu/api/v1';
// 从这一年开始拉取活动；更早的活动即使账号里有也不会出现在页面上。
const INTERVALS_FIRST_YEAR = 2015;
const INTERVALS_ACTIVITY_FIELDS =
    'id,name,type,sub_type,start_date,start_date_local,distance,moving_time,elapsed_time,average_heartrate,average_speed,total_elevation_gain,source,external_id';
// 地图请求用小并发，避免被上游限流；单个失败只 warn，不中断整次同步。
const ROUTE_CONCURRENCY = 5;
// intervals.icu 列表接口单次最多返回 500 条：拉满就说明可能还有下一页，必须再切窗口重拉。
const ACTIVITY_PAGE_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
// 单次同步的列表请求预算。正常全量（十来年、偶尔二分）远低于此；
// 上游若忽略 oldest/newest 恒返回同一批 500 条，二分永远不会收敛，
// 没有上限会把整次同步拖到 5 分钟超时并连打上游（实测单年窗 740 次请求）。
const MAX_LIST_REQUESTS = 200;

/** 'YYYY-MM-DD' → 自 epoch 起的天数（UTC，纯日期运算，不涉及本地时区）。 */
function dayOf(isoDate) {
    return Math.round(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

/** 自 epoch 起的天数 → 'YYYY-MM-DD'。 */
function isoOf(day) {
    return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 拉一个日期窗口的活动，返回 { data, truncated }。拉满 ACTIVITY_PAGE_LIMIT 时无法判断是否被截断，
 * 就把窗口二分后分别重拉、合并返回（去重交给调用方）。单日窗口仍拉满则无法再切：
 * 标记 truncated，由 collect 报 complete=false，让执行器保留旧数据，而不是静默少写几条。
 */
async function fetchActivities(ctx, { oldest, newest }, authorization, athleteId, budget) {
    if (budget.used >= budget.max) {
        throw new Error(`[intervals] 列表请求已达上限 ${budget.max} 次仍未收敛，疑似上游忽略窗口参数，本次同步放弃（保留旧数据）`);
    }
    budget.used += 1;
    const params = new URLSearchParams({ oldest, newest, limit: String(ACTIVITY_PAGE_LIMIT), fields: INTERVALS_ACTIVITY_FIELDS });
    const url = `${INTERVALS_BASE}/athlete/${encodeURIComponent(athleteId)}/activities?${params}`;
    const data = await ctx.fetchJson(url, { headers: { Authorization: authorization } }, 30000);
    if (!Array.isArray(data)) throw new Error(`[intervals] ${oldest} ~ ${newest} 返回了非数组活动数据`);
    if (data.length < ACTIVITY_PAGE_LIMIT) return { data, truncated: false };

    const first = dayOf(oldest);
    const last = dayOf(newest);
    if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first) {
        ctx.log.warn(`[intervals] ${oldest} ~ ${newest} 达到单次 ${ACTIVITY_PAGE_LIMIT} 条上限且窗口已不可再切分，可能有活动被截断`);
        return { data, truncated: true };
    }
    const mid = Math.floor((first + last) / 2);
    const left = await fetchActivities(ctx, { oldest, newest: isoOf(mid) }, authorization, athleteId, budget);
    const right = await fetchActivities(ctx, { oldest: isoOf(mid + 1), newest }, authorization, athleteId, budget);
    ctx.log.warn(`[intervals] ${oldest} ~ ${newest} 达到 ${ACTIVITY_PAGE_LIMIT} 条上限，已二分窗口重拉（${left.data.length} + ${right.data.length}）`);
    return { data: [...left.data, ...right.data], truncated: left.truncated || right.truncated };
}

export const meta = {
    id: 'intervals',
    optional: false,
    credentials: ['INTERVALS_ICU_API_KEY'],
    optionalCredentials: ['INTERVALS_ICU_ATHLETE_ID', 'SYNC_FULL'],
    sensitiveHeaders: ['authorization'],
    datasets: ['intervals.activities'],
    datasetVersions: { 'intervals.activities': 1 },
    description: 'intervals.icu 全量活动 + 轨迹增量缓存，按 start_date_local 升序'
};

/** 拉取单个活动的轨迹；返回 { polyline } 或 { error }，两者都没有表示上游确实没有 GPS 数据。 */
async function fetchIntervalsMap(ctx, id, authorization) {
    try {
        const data = await ctx.fetchJson(`${INTERVALS_BASE}/activity/${encodeURIComponent(id)}/map`, { headers: { Authorization: authorization } }, 20000);
        return { polyline: polylineFromMap(data) };
    } catch (error) {
        ctx.log.warn(`[intervals] 活动 ${id} 地图获取失败: ${error.message}`);
        return { error: error.message };
    }
}

export async function collect(ctx) {
    const apiKey = ctx.env.INTERVALS_ICU_API_KEY;
    const athleteId = ctx.env.INTERVALS_ICU_ATHLETE_ID || '0';
    const fullSync = ctx.env.SYNC_FULL === '1';
    const authorization = `Basic ${Buffer.from(`API_KEY:${apiKey}`).toString('base64')}`;

    const rawById = new Map();
    const windowSummary = [];
    let rawTotal = 0;
    // 列表请求预算跨窗口共享：一个年窗失控（上游不认窗口参数）也不会把整次同步拖死
    const budget = { used: 0, max: MAX_LIST_REQUESTS };
    let truncated = false;
    const thisYear = new Date().getUTCFullYear();
    for (const { oldest, newest } of yearWindows(INTERVALS_FIRST_YEAR, thisYear)) {
        const { data, truncated: winTruncated } = await fetchActivities(ctx, { oldest, newest }, authorization, athleteId, budget);
        if (winTruncated) truncated = true;
        for (const activity of data) {
            if (activity?.id) rawById.set(String(activity.id), activity);
        }
        rawTotal += data.length;
        windowSummary.push(`${oldest.slice(0, 4)}:${data.length}`);
    }
    // 空结果多半是认证/上游异常：拒绝写入，避免用空数组覆盖线上数据。
    if (rawById.size === 0) throw new Error('[intervals] intervals.icu 返回 0 条活动，拒绝覆盖已有数据');
    ctx.log(`[intervals] 分年拉取 ${windowSummary.join(' ')} → 合计 ${rawTotal} 条，按 id 去重后 ${rawById.size} 条`);
    if (rawTotal !== rawById.size) ctx.log.warn(`[intervals] 分年窗口有 ${rawTotal - rawById.size} 条重复活动（已按 id 去重）`);

    const previous = ctx.previous('intervals.activities');
    const cachedRoutes = new Map(
        (Array.isArray(previous) ? previous : [])
            .filter((item) => item?.id && typeof item.polyline === 'string' && item.polyline.length > 0)
            .map((item) => [String(item.id), item.polyline])
    );
    const activities = applyRouteCache(
        [...rawById.values()].map((activity) => toActivity(activity)),
        cachedRoutes,
        fullSync
    );
    const total = activities.length;
    const reused = activities.filter((activity) => activity.polyline).length;

    const pending = pendingRouteIds(activities);
    const byId = new Map(activities.map((activity) => [activity.id, activity]));
    let fetched = 0;
    let empty = 0;
    let failed = 0;
    for (let index = 0; index < pending.length; index += ROUTE_CONCURRENCY) {
        const batch = pending.slice(index, index + ROUTE_CONCURRENCY);
        const results = await Promise.all(batch.map(async (id) => ({ id, ...(await fetchIntervalsMap(ctx, id, authorization)) })));
        for (const result of results) {
            if (result.polyline) {
                byId.get(result.id).polyline = result.polyline;
                fetched += 1;
            } else if (result.error) {
                failed += 1;
            } else {
                // 上游这条活动本身没有 GPS（室内跑步/器械等），不算失败，下次同步也拉不到。
                empty += 1;
            }
        }
        if (pending.length > ROUTE_CONCURRENCY) ctx.log(`[intervals] 轨迹进度 ${Math.min(index + batch.length, pending.length)}/${pending.length}`);
    }

    const withRoute = activities.filter((activity) => activity.polyline).length;
    ctx.log(
        `[intervals] 活动 ${total} 条（${fullSync ? '全量' : '全量活动 + 增量轨迹'}），复用轨迹 ${reused} 条，新拉轨迹 ${fetched} 条，上游无轨迹 ${empty} 条，失败 ${failed} 条，有轨迹 ${withRoute} 条`
    );
    return {
        outputs: [
            {
                dataset: 'intervals.activities',
                data: sortActivities(activities),
                // 单日窗口也拉满时无法再切：报未拉完，执行器保留旧数据，不拿可能缺条的结果覆盖
                complete: !truncated,
                progress: truncated ? `列表请求 ${budget.used} 次，单日窗口仍拉满 ${ACTIVITY_PAGE_LIMIT} 条` : undefined
            }
        ]
    };
}
