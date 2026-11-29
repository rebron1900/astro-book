/**
 * intervals.icu 每日 wellness（健康）→ src/data/health.json（/health/ 健康页）。
 *
 * 与 intervals 活动源分开成一个来源：活动源每次全量拉活动 + 轨迹增量，改它会影响
 * 既有 golden 用例；健康数据只有一条 wellness 请求，失败时各自保留旧文件。
 *
 * 口径：
 * - 一次拉全量历史（oldest 固定 2015-01-01，newest 取北京时间今天），按日期升序输出；
 * - 上游 wellness 有 40 多个字段，这里只留页面用得到的 10 个，避免把整份隐私数据带进仓库；
 * - 字段缺失一律写 null（页面按 null 跳过），日期是 intervals.icu 的 `id`（运动员本地日期）。
 */
const INTERVALS_BASE = 'https://intervals.icu/api/v1';
const FIRST_DAY = '2015-01-01';

/** 上游字段 → 本地字段；只保留白名单，bodyFat / 血糖 / 血压这类没有数据也不打算展示。 */
const KEEP = ['restingHR', 'hrv', 'sleepSecs', 'sleepScore', 'sleepQuality', 'steps', 'weight', 'ctl', 'atl', 'ctlLoad'];

function num(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 保留 1 位小数：ctl/atl 上游是 13.469804 这种长小数，页面只用到 1 位，省一半体积。 */
function round1(value) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

/** wellness 原始记录 → 本地精简记录（字段与 KEEP 一一对应；显式写全，类型才不会被推断成两个字段）。 */
export function toHealthDay(raw) {
    return {
        id: String(raw.id),
        updated: typeof raw.updated === 'string' ? raw.updated : undefined,
        restingHR: num(raw.restingHR),
        hrv: num(raw.hrv),
        sleepSecs: num(raw.sleepSecs),
        sleepScore: num(raw.sleepScore),
        sleepQuality: num(raw.sleepQuality),
        steps: num(raw.steps),
        weight: round1(raw.weight),
        ctl: round1(raw.ctl),
        atl: round1(raw.atl),
        ctlLoad: num(raw.ctlLoad)
    };
}

export const meta = {
    id: 'health',
    optional: true, // 健康数据拿不到时只告警，保留已有 health.json，不影响整站构建
    credentials: ['INTERVALS_ICU_API_KEY'],
    optionalCredentials: ['INTERVALS_ICU_ATHLETE_ID'],
    sensitiveHeaders: ['authorization'],
    datasets: ['intervals.health'],
    datasetVersions: { 'intervals.health': 1 },
    description: 'intervals.icu 每日 wellness（静息心率 / HRV / 睡眠 / 步数 / 体重 / 训练负荷），按日期升序'
};

/** 北京时间当天（CI 跑 UTC 时不能用 toISOString 直接切，凌晨会错一天）。 */
export function todayInChina(now = Date.now()) {
    return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}


export async function collect(ctx) {
    const apiKey = ctx.env.INTERVALS_ICU_API_KEY;
    if (!apiKey) throw new Error('[health] 缺少 INTERVALS_ICU_API_KEY');
    const athleteId = ctx.env.INTERVALS_ICU_ATHLETE_ID || '0';
    const authorization = `Basic ${Buffer.from(`API_KEY:${apiKey}`).toString('base64')}`;
    const params = new URLSearchParams({ oldest: FIRST_DAY, newest: todayInChina() });
    const url = `${INTERVALS_BASE}/athlete/${encodeURIComponent(athleteId)}/wellness?${params}`;
    const data = await ctx.fetchJson(url, { headers: { Authorization: authorization } }, 30000);
    if (!Array.isArray(data)) throw new Error('[health] wellness 返回了非数组数据');
    // 空结果多半是认证/上游异常：拒绝写入，避免用空数组覆盖线上数据。
    if (data.length === 0) throw new Error('[health] wellness 返回 0 条，拒绝覆盖已有数据');

    const byDay = new Map();
    for (const raw of data) {
        if (!raw?.id) continue;
        byDay.set(String(raw.id), toHealthDay(raw));
    }
    const days = [...byDay.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const withBody = days.filter((day) => day.restingHR !== null || day.sleepSecs !== null || day.steps !== null).length;
    ctx.log(`[health] wellness ${days.length} 天（${days[0].id} → ${days[days.length - 1].id}），其中有静息心率/睡眠/步数的 ${withBody} 天`);
    return { outputs: [{ dataset: 'intervals.health', data: days, complete: true }] };
}
