/**
 * modureader 阅读数据聚合（纯函数，不碰网络 / 文件 / document）。
 *
 * 数据来源：modureader（Flutter 阅读器）把记录级数据分片同步到用户自己的 WebDAV：
 * `<WebDAV 根>/modu/record-log-v1/<首字符 0-9a-f>/<sha256>.db`，每个都是标准 SQLite，
 * 表结构相同（`modu_sync_records(kind, sync_id, clock, revision, deleted, payload, …)`）。
 * 注意：不存在 `database8.db`；每次都必须枚举分片目录，新书会新建分片。
 *
 * 记录形态（真实数据核过）：
 * - kind='time'     `{ book_id: "md5:<file_md5>", date: "YYYY-MM-DD" | "YYYY-MM-DDTHH:MM:SS", reading_time: <秒>, round }`
 *                   （modureader ≥1.3.13 每次阅读独立一条，`date` 为本地开始时刻；旧数据为纯日期）
 * - kind='book'     `{ title, author, cover_path, file_md5, … }`，其 sync_id 就是 `md5:<file_md5>`
 * - kind='position' `{ last_read_position, reading_percentage }`，payload 里没有 book_id，靠 sync_id 关联
 * - kind='note'     `{ book_id, chapter, content, reader_note, color, create_time }`；note 的 sync_id 不是书 id
 *
 * 口径（写死）：
 * - `reading_time` 单位秒；同一 (date, book) 的多个 round 全部相加。
 * - `date` 必须是合理自然日：≥2000-01-01 且 ≤北京时间今天 + 1 天，越界丢弃并计入 warnings。
 * - 只统计 deleted=0 的记录；book 的墓碑会连带剔除其 time/note/position。
 * - 某天某书累计秒数 < MIN_DAY_SECONDS（默认 120 秒）的卡片不输出，也不计入任何合计。
 *
 * 输出是**公开白名单**——这个仓库是公开的，reading.json 会进版本库：
 * 只留书名 / 作者 / 简介 / 封面键 / 日期 / 当日秒数 / 划线正文、章节、批注、划线日期 / 每本累计 / 取整后的阅读进度百分比（含按当天累计时长推算的进度）。
 * 简介有两种来源（顺序即优先级）：src/data/book-meta.json 里人工写死的；以及
 * src/data/book-descriptions.json 里由 scripts/sync-book-descriptions.mjs 从 NeoDB 取回的（已剔除宣传语）。
 * 两边都没有就不输出该字段，页面自动收回到「书名 + 作者」。
 * 绝不输出 file_md5、file_path、cover_path、cfi、last_read_position、原始 reading_percentage 小数、
 * clock、revision、deleted、原始 db 路径。
 */

export interface ModuSyncRecord {
    kind: string;
    sync_id: string;
    local_id?: number | string | null;
    clock: number | string | null;
    revision: number | string | null;
    deleted: number | string | null;
    payload: string | null;
    narration?: string | null;
}

export interface ModuSyncRow {
    db: string;
    record: ModuSyncRecord;
}

/** 一条划线（tooltip 用）。 */
export interface ReadingHighlight {
    chapter: string;
    content: string;
    readerNote: string;
    /**
     * 划线日期（北京时间 YYYY-MM-DD，取自 note 的 create_time）。
     * 卡片是「一本书一天一张」，所以它通常等于卡片日期；只有 create_time
     * 缺失或与阅读日不一致时才不同——面板据此按日期分组，区分是哪天划的。
     */
    date: string;
}

export interface ReadingDayBook {
    title: string;
    author?: string;
    /** 书籍简介：book-meta.json（人工）优先，其次 book-descriptions.json（NeoDB 自动取回）。 */
    description?: string;
    seconds: number;
    /**
     * 这本书的阅读进度（0-100 的整数，取自 position 记录的 reading_percentage）。
     * 「没开始读」（last_read_position 为空且 reading_percentage 为 0）时整个字段不出现，
     * 页面据此区分「0%」和「未开始」，不会渲染成一排 0% 进度条。
     */
    progress?: number;
    /**
     * 截至当天的**推算**进度（0-100 整数），与 progress 语义分开：
     * position 是覆盖式快照、没有历史，所以只有「最后一次同步」那天是真实值，
     * 其余日期按 `最终 progress × 截至当天累计秒数 ÷ 该书总秒数` 线性分摊。
     * 分母只算入选卡片（≥ MIN_DAY_SECONDS）的秒数，因此最后一天的推算值必然等于 progress。
     * 渲染层据此决定是否加 `≈`（等值时不加）。progress 字段保持原义，不参与推算。
     */
    progressEst?: number;
    /** 封面键：sha256(file_md5) 前 12 位，不是 file_md5 本身。取不到就省略。 */
    cover?: string;
    /**
     * 当天该书最后一次阅读的结束时间戳（Unix ms，跨午夜时夹紧到当天 23:59:59 北京时间，
     * 保证与 `date` 归属同一自然日）。旧版纯日期记录没有时刻，省略该字段。
     */
    lastReadAt?: number;
    /**
     * 当天各次阅读时段（北京时间，按开始时刻升序，如 `["08:15–08:40", "21:30–22:05"]`）。
     * 旧版纯日期记录没有时刻，省略该字段。
     */
    intervals?: string[];
    highlights: ReadingHighlight[];
}

export interface ReadingDay {
    date: string;
    seconds: number;
    /** 当天所有入选书目中最晚的阅读结束时间戳（Unix ms）；旧版纯日期数据省略。 */
    lastReadAt?: number;
    books: ReadingDayBook[];
}

export interface ReadingBookSummary {
    title: string;
    author?: string;
    description?: string;
    seconds: number;
    days: number;
    /** 同 ReadingDayBook.progress：0-100 整数，未开始时省略。 */
    progress?: number;
    cover?: string;
}

export interface ReadingData {
    generatedAt: string;
    source: string;
    totals: { seconds: number; days: number; books: number };
    books: ReadingBookSummary[];
    days: ReadingDay[];
    warnings: string[];
}

export const READING_SOURCE = 'modureader-webdav';

/** 单卡最多带多少条划线（超出只留计数文字，不进 DOM）。 */
export const MAX_HIGHLIGHTS = 30;

/**
 * 一张「某天某书」卡片的最低时长（秒）。不足这个数的卡片不展示，也不计入任何合计。
 * 2 分钟以内的碎片阅读多半是打开书翻了两页，会把时间线撑得很碎。阈值集中在这里，便于以后调整。
 */
export const MIN_DAY_SECONDS = 120;

/**
 * 阅读进度分档：卡片进度条 / 气泡按进度取语义色，颜色本身复用系统 --hint-color-* 变量
 * （只在这里决定「哪个百分比用哪档」，模板只把它映射成 data-tier，不写死颜色）。
 * 区间：<34% danger（红）、34%–66% warning（黄）、≥67% info（蓝，含 100% 已读完）。
 */
export const PROGRESS_TIERS = [
    { tier: 'danger', below: 34 },
    { tier: 'warning', below: 67 },
    { tier: 'info', below: 101 }
] as const;

export type ProgressTier = (typeof PROGRESS_TIERS)[number]['tier'];

/** 0–100 的整数进度 → 分档名；越界值按最近的一端处理。 */
export function progressTier(percent: number): ProgressTier {
    const p = Math.max(0, Math.min(100, percent));
    for (const { tier, below } of PROGRESS_TIERS) {
        if (p < below) return tier;
    }
    return 'info';
}

/**
 * 进度气泡要不要渲染：读完的书（真实快照与展示值都是 100，即最后一次同步那天）留满条但不出气泡、
 * 也不显示 100%——条本身照画（蓝），只是没有文字。
 */
export function showsProgressBadge(shown: number | null, real: number | null): boolean {
    if (shown === null) return false;
    return !(shown === 100 && real === 100);
}

const KIND_TIME = 'time';
const KIND_BOOK = 'book';
const KIND_NOTE = 'note';
const KIND_POSITION = 'position';

function asText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (value instanceof Uint8Array) return new TextDecoder().decode(value);
    if (typeof value === 'object' && value !== null && 'data' in value) {
        const data = (value as { data?: unknown }).data;
        if (data instanceof Uint8Array) return new TextDecoder().decode(data);
        if (Array.isArray(data)) return new TextDecoder().decode(Uint8Array.from(data as number[]));
    }
    return String(value);
}

function asNumber(value: unknown, fallback = 0): number {
    if (value === null || value === undefined || value === '') return fallback;
    const n = typeof value === 'number' ? value : Number(asText(value));
    return Number.isFinite(n) ? n : fallback;
}

/** 只有明确的「未删除」才算存活；其余一律当已删（宁可少算）。 */
function isDeleted(value: unknown): boolean {
    if (value === null || value === undefined || value === '') return false;
    const text = asText(value).trim().toLowerCase();
    if (text === '0' || text === 'false') return false;
    const n = Number(text);
    if (Number.isFinite(n)) return n !== 0;
    return true;
}

function parsePayload(raw: unknown): Record<string, unknown> | null {
    const text = asText(raw).trim();
    if (!text) return null;
    try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
const CN_OFFSET_MS = 8 * 3600 * 1000;

function isIsoDate(value: string): boolean {
    const m = DATE_RE.exec(value);
    if (!m) return false;
    const [, y, mo, d] = m;
    const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
    return dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(mo) - 1 && dt.getUTCDate() === Number(d);
}

/**
 * 解析 `kind='time'` 的 `payload.date`：
 * - 旧版纯日期：`YYYY-MM-DD` → `{ date, startedAtMs: null }`
 * - 新版（modureader ≥1.3.13）：`YYYY-MM-DDTHH:MM:SS`（或空格分隔、可选时区）→ `{ date, startedAtMs }`
 *   不带时区后缀时按北京时间（+08:00）解释，避免 UTC CI runner 偏移。
 */
export function parseReadingTimeDate(raw: string): { date: string; startedAtMs: number | null } | null {
    const text = raw.trim();
    if (!text) return null;
    if (DATE_RE.test(text)) {
        return isIsoDate(text) ? { date: text, startedAtMs: null } : null;
    }
    const m = DATETIME_RE.exec(text);
    if (!m) return null;
    const [, y, mo, d, hh, mi, ss = '00', tz] = m;
    const dayPart = `${y}-${mo}-${d}`;
    if (!isIsoDate(dayPart)) return null;
    const h = Number(hh);
    const min = Number(mi);
    const sec = Number(secStr(ss));
    if (h > 23 || min > 59 || sec > 59) return null;
    const zone = tz ? (tz === 'Z' ? 'Z' : tz.includes(':') ? tz : `${tz.slice(0, 3)}:${tz.slice(3)}`) : '+08:00';
    const ms = Date.parse(`${dayPart}T${hh}:${mi}:${ss}${zone}`);
    if (!Number.isFinite(ms)) return null;
    const cnDate = new Date(ms + CN_OFFSET_MS).toISOString().slice(0, 10);
    return { date: cnDate, startedAtMs: ms };
}

function secStr(ss: string): string {
    return ss || '00';
}

function formatCnHm(ms: number): string {
    const d = new Date(ms + CN_OFFSET_MS);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function formatSessionInterval(dayIso: string, startMs: number, seconds: number): string {
    const endMs = startMs + Math.max(0, seconds) * 1000;
    const startLabel = formatCnHm(startMs);
    const endDay = new Date(endMs + CN_OFFSET_MS).toISOString().slice(0, 10);
    const endLabel = endDay === dayIso ? formatCnHm(endMs) : `${endDay.slice(5)} ${formatCnHm(endMs)}`;
    return `${startLabel}–${endLabel}`;
}

/** 把结束时刻夹紧到 `dayIso` 的北京时间当天（23:59:59），避免跨午夜阅读把卡片推到次日。 */
function clampToBeijingDay(dayIso: string, ms: number): number {
    const dayStart = Date.parse(`${dayIso}T00:00:00+08:00`);
    const dayEnd = dayStart + 86400 * 1000 - 1000;
    return Math.min(Math.max(ms, dayStart), dayEnd);
}

export const EARLY_DATE_FLOOR = '2000-01-01';

/** 北京时间（UTC+8）的今天。 */
export function beijingToday(now: Date = new Date()): string {
    return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function shiftIsoDate(isoDate: string, offsetDays: number): string {
    return new Date(Date.parse(`${isoDate}T00:00:00Z`) + offsetDays * 86400000).toISOString().slice(0, 10);
}

/** 合理区间：≥2000-01-01 且 ≤北京时间今天 + 1 天。 */
export function isPlausibleDate(date: string, todayIso: string = beijingToday()): boolean {
    if (!isIsoDate(date)) return false;
    if (date < EARLY_DATE_FLOOR) return false;
    return date <= shiftIsoDate(todayIso, 1);
}

export interface VersionKey {
    clock: number;
    revision: number | null;
    deleted: boolean;
}

export function versionOf(record: ModuSyncRecord): VersionKey {
    const revisionRaw = asText(record.revision).trim();
    return {
        clock: asNumber(record.clock),
        revision: revisionRaw === '' ? null : asNumber(revisionRaw, NaN),
        deleted: isDeleted(record.deleted)
    };
}

/**
 * 版本比较，>0 表示 b 更新：clock 大者胜 → clock 相等比 revision → 再相等取 deleted。
 * 墓碑与活记录 clock 撞车时取删除（少算优于多算）。只告警，不中断同步。
 */
export function compareVersion(a: VersionKey, b: VersionKey): number {
    if (a.clock !== b.clock) return a.clock - b.clock;
    const ar = a.revision === null || !Number.isFinite(a.revision) ? -1 : a.revision;
    const br = b.revision === null || !Number.isFinite(b.revision) ? -1 : b.revision;
    if (ar !== br) return ar - br;
    if (a.deleted !== b.deleted) return a.deleted ? 1 : -1;
    return 0;
}

function sameVersion(a: ModuSyncRecord, b: ModuSyncRecord): boolean {
    return compareVersion(versionOf(a), versionOf(b)) === 0 && asText(a.payload) === asText(b.payload);
}

/**
 * 多分片合并：按 (kind, sync_id) 分区，逐条比版本。
 * 真实数据里同一个 position 会在多个分片重复出现，必须去重。
 */
export function mergeSyncRows(rows: ModuSyncRow[], log?: (line: string) => void): { records: ModuSyncRecord[]; conflicts: number } {
    const best = new Map<string, { record: ModuSyncRecord; db: string }>();
    let conflicts = 0;
    for (const { db, record } of rows) {
        if (!record || !record.kind) continue;
        if (record.sync_id === null || record.sync_id === undefined) continue;
        const key = `${record.kind}\u0000${String(record.sync_id)}`;
        const prev = best.get(key);
        if (!prev) {
            best.set(key, { record, db });
            continue;
        }
        const cmp = compareVersion(versionOf(prev.record), versionOf(record));
        if (cmp > 0) continue;
        if (cmp < 0) {
            best.set(key, { record, db });
            continue;
        }
        if (sameVersion(prev.record, record)) continue;
        conflicts += 1;
        log?.(`[reading] 冲突 ${record.kind}/${String(record.sync_id)}：${prev.db} 与 ${db} 版本相同但内容不同，沿用先出现者`);
    }
    return { records: [...best.values()].map((v) => v.record), conflicts };
}

/** 线性同余式的稳定短摘要：不引 crypto，浏览器/Node 结果一致；只用于封面键。 */
export function coverKeyOf(fileMd5: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x1000193;
    for (let i = 0; i < fileMd5.length; i += 1) {
        const c = fileMd5.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.slice(0, 12);
}

/** 笔记的日期：`payload.create_time` 可能是秒/毫秒时间戳，也可能是 ISO 字符串，统一按北京时间取日期。 */
function noteDate(payload: Record<string, unknown>): string {
    const raw = payload.create_time ?? payload.created_at ?? payload.date;
    const text = asText(raw).trim();
    if (!text) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) return '';
    const ms = n > 1e11 ? n : n * 1000;
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 「32 分钟」/「1 小时 12 分」；页面直接用，避免各算一遍。 */
export function formatDuration(seconds: number): string {
    const total = Math.max(0, Math.round(seconds));
    const minutes = Math.round(total / 60);
    if (minutes < 60) return `${minutes} 分钟`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

/** 作者是这些占位值时整行不渲染（真实数据里 2 本为 Unknown）。 */
const UNKNOWN_AUTHOR = /^(unknown|未知|佚名|n\/?a|null|none|-+)$/i;

function authorOrEmpty(raw: string): string {
    const text = raw.trim();
    if (!text || UNKNOWN_AUTHOR.test(text)) return '';
    return text;
}

/** 取不到书名时的占位：不用 md5，避免把标识写进公开 JSON。 */
const UNTITLED = '未命名书籍';

/**
 * 聚合。只输出公开白名单字段。
 *
 * @param records 已按 (kind, sync_id) 合并好的行
 * @param options.now 生成时间（测试里固定）
 * @param options.titleOverrides 人工映射表（key 为 sync_id 或书名），见 scripts/lib/book-title.mjs
 * @param options.bookMeta 书籍简介表（key 为书名）：人工 book-meta.json 与 NeoDB 自动取回的表合并，前者优先。
 */
export function buildReadingData(
    records: ModuSyncRecord[],
    options: {
        now?: Date;
        titleOverrides?: Record<string, { title?: string; author?: string; hide?: boolean }>;
        bookMeta?: Record<string, { description?: string }>;
        /** 归并同名书时用的书名归一（生产传清洗规则；不传则按书名原样相等判断）。 */
        titleMerger?: (title: string) => string;
    } = {}
): ReadingData {
    const now = options.now ?? new Date();
    const todayIso = beijingToday(now);
    const overrides = options.titleOverrides ?? {};
    const bookMeta = options.bookMeta ?? {};
    const descriptionOf = (title: string) => asText(bookMeta[title]?.description).trim();
    const warnings: string[] = [];
    let droppedDates = 0;
    let unmappedNotes = 0;
    let droppedShortCards = 0;

    const overrideFor = (syncId: string, title: string) => overrides[syncId] ?? overrides[title] ?? null;

    // 1) 书名表：sync_id → { title, author, cover }
    const bookById = new Map<string, { title: string; author: string; cover?: string; clock: number }>();
    const deletedBooks = new Set<string>();
    for (const record of records) {
        if (record.kind !== KIND_BOOK) continue;
        const syncId = asText(record.sync_id).trim();
        if (!syncId) continue;
        if (isDeleted(record.deleted)) {
            deletedBooks.add(syncId);
            continue;
        }
        const payload = parsePayload(record.payload);
        if (!payload) continue;
        const clock = asNumber(record.clock);
        const prev = bookById.get(syncId);
        if (prev && prev.clock > clock) continue;

        const rawTitle = asText(payload.title).trim();
        const fileMd5 = asText(payload.file_md5).trim();
        const override = overrideFor(syncId, rawTitle);
        if (override?.hide) {
            deletedBooks.add(syncId);
            continue;
        }
        const authorRaw = asText(payload.author).trim();
        const coverPath = asText(payload.cover_path).trim();
        bookById.set(syncId, {
            title: override?.title || rawTitle || UNTITLED,
            author: authorOrEmpty(override?.author ?? authorRaw),
            cover: coverPath && fileMd5 ? coverKeyOf(fileMd5) : undefined,
            clock
        });
    }

    // 2) 划线：按 (日期, 书) 归组，note 用 payload.book_id 关联
    const notesByDayBook = new Map<string, { chapter: string; content: string; readerNote: string; date: string; created: number }[]>();
    for (const record of records) {
        if (record.kind !== KIND_NOTE || isDeleted(record.deleted)) continue;
        const payload = parsePayload(record.payload);
        if (!payload) continue;
        const bookId = asText(payload.book_id).trim();
        if (!bookId) {
            unmappedNotes += 1;
            continue;
        }
        if (deletedBooks.has(bookId)) continue;
        const date = noteDate(payload);
        if (!isPlausibleDate(date, todayIso)) {
            droppedDates += 1;
            continue;
        }
        const content = asText(payload.content).trim();
        if (!content) continue;
        const key = `${date}\u0000${bookId}`;
        const list = notesByDayBook.get(key) ?? [];
        list.push({
            chapter: asText(payload.chapter).trim(),
            content,
            readerNote: asText(payload.reader_note).trim(),
            date,
            created: asNumber(payload.create_time ?? payload.created_at)
        });
        notesByDayBook.set(key, list);
    }

    // 3) time：按 (日期, 书) 累加秒数，并保留带时刻的阅读时段（modureader ≥1.3.13）
    interface DayBookBucket {
        seconds: number;
        sessions: { startMs: number; seconds: number }[];
    }
    const dayMap = new Map<string, Map<string, DayBookBucket>>();
    for (const record of records) {
        if (record.kind !== KIND_TIME || isDeleted(record.deleted)) continue;
        const payload = parsePayload(record.payload);
        if (!payload) continue;
        const parsedDate = parseReadingTimeDate(asText(payload.date));
        if (!parsedDate || !isPlausibleDate(parsedDate.date, todayIso)) {
            droppedDates += 1;
            continue;
        }
        const { date, startedAtMs } = parsedDate;
        const bookId = asText(payload.book_id).trim();
        if (!bookId || deletedBooks.has(bookId)) continue;
        const seconds = Math.max(0, Math.round(asNumber(payload.reading_time)));
        if (seconds === 0) continue;
        const booksOfDay = dayMap.get(date) ?? new Map<string, DayBookBucket>();
        const bucket = booksOfDay.get(bookId) ?? { seconds: 0, sessions: [] };
        bucket.seconds += seconds;
        if (startedAtMs !== null) {
            bucket.sessions.push({ startMs: startedAtMs, seconds });
        }
        booksOfDay.set(bookId, bucket);
        dayMap.set(date, booksOfDay);
    }

    // 3.5) position：书 id → 阅读进度。payload 里没有 book_id，靠 sync_id 关联。
    //      「last_read_position 为空 + 0.0」是没开始读，不是读到 0%，整条丢掉（进度字段不出现）。
    const positionByBook = new Map<string, { pct: number; clock: number }>();
    for (const record of records) {
        if (record.kind !== KIND_POSITION || isDeleted(record.deleted)) continue;
        const syncId = asText(record.sync_id).trim();
        if (!syncId || deletedBooks.has(syncId)) continue;
        const payload = parsePayload(record.payload);
        if (!payload) continue;
        const position = asText(payload.last_read_position).trim();
        const raw = asNumber(payload.reading_percentage, NaN);
        if (!position || !Number.isFinite(raw)) continue;
        const pct = Math.max(0, Math.min(100, Math.round(raw * 100)));
        const clock = asNumber(record.clock);
        const prev = positionByBook.get(syncId);
        if (prev && prev.clock > clock) continue;
        positionByBook.set(syncId, { pct, clock });
    }

    // 4) 组装 days（日期倒序，当日书目按时长降序）
    //    同一本书可能被多次导入（file_md5 不同 → 两条 book 记录），同一天就会出现两张同名卡片。
    //    这里只按「书名完全相同」归并：秒数相加、划线合并去重；不做模糊匹配，避免误合真同名的不同书。
    const mergeTitle = options.titleMerger ?? ((title: string) => title);
    const titleOf = (bookId: string) => {
        const meta = bookById.get(bookId);
        const title = meta?.title ?? UNTITLED;
        return mergeTitle(title);
    };

    let totalSeconds = 0;
    const perBook = new Map<string, { title: string; author?: string; cover?: string; seconds: number; days: Set<string>; progress?: number; progressClock?: number }>();
    /** 同名书可能有多个 sync_id，取 clock 最新的那条进度（最近在读的那份）。 */
    const latestPosition = (ids: string[]) => {
        let best: { pct: number; clock: number } | null = null;
        for (const id of ids) {
            const found = positionByBook.get(id);
            if (found && (!best || found.clock > best.clock)) best = found;
        }
        return best;
    };
    const days: ReadingDay[] = [...dayMap.entries()]
        .map(([date, booksOfDay]) => {
            // 当日按清洗后书名归并
            // 告警要能看出「并进来的是哪一份」：原始书名 + 封面键 + 那一份的秒数，
            // 否则两条都叫同一个名字、读起来像 bug。
            const byDayTitle = new Map<string, { bookId: string; title: string; seconds: number; sessions: { startMs: number; seconds: number }[] }>();
            const mergedToday: string[] = [];
            for (const [bookId, bucket] of booksOfDay) {
                const { seconds, sessions } = bucket;
                const title = titleOf(bookId);
                const st = byDayTitle.get(title);
                if (!st) {
                    byDayTitle.set(title, { bookId, title, seconds, sessions: [...sessions] });
                    continue;
                }
                const meta = bookById.get(bookId);
                const raw = meta?.title ?? title;
                const extra = [raw !== title ? `原始书名「${raw}」` : '书名相同', meta?.cover ? `封面 ${meta.cover}` : '无封面'].join('，');
                mergedToday.push(`${date}：「${title}」并入了另一份 ${seconds} 秒的重复记录（${extra}）`);
                if (seconds > st.seconds) st.bookId = bookId; // 封面取时长较长那条
                st.seconds += seconds;
                st.sessions.push(...sessions);
            }
            for (const line of mergedToday) {
                warnings.push(`同名书归并 ${line}`);
            }

            // 不足 MIN_DAY_SECONDS 的当日卡片不展示；若整天都没留下来，这一天整条消失。
            // 归并之后才判断，算的是这本书当天真实的累计秒数。
            const keptToday = [...byDayTitle.values()].filter(({ seconds }) => seconds >= MIN_DAY_SECONDS);
            droppedShortCards += byDayTitle.size - keptToday.length;

            const books: ReadingDayBook[] = keptToday
                .map(({ bookId, title, seconds, sessions }) => {
                    const meta = bookById.get(bookId);
                    // 不在这里截断：卡片要显示「还有 N 条」，截断在渲染层做（renderHighlights）
                    // 同一本书的多个 sync_id 都要合并（按清洗后书名，去重后保留首次出现的章节 / 批注）
                    const ids = [...booksOfDay.keys()].filter((id) => titleOf(id) === title);
                    const seenContent = new Set<string>();
                    const highlights: ReadingHighlight[] = [];
                    for (const id of ids) {
                        for (const note of (notesByDayBook.get(`${date}\u0000${id}`) ?? []).sort((a, b) => a.created - b.created)) {
                            const content = String(note.content ?? '').trim();
                            if (!content || seenContent.has(content)) continue;
                            seenContent.add(content);
                            highlights.push({ chapter: note.chapter, content, readerNote: note.readerNote, date: note.date });
                        }
                    }

                    const stat = perBook.get(title) ?? { title, seconds: 0, days: new Set<string>() };
                    stat.seconds += seconds;
                    stat.days.add(date);
                    if (!stat.author && meta?.author) stat.author = meta.author;
                    if (!stat.cover && meta?.cover) stat.cover = meta.cover;
                    const position = latestPosition(ids);
                    if (position && (!stat.progressClock || position.clock > stat.progressClock)) {
                        stat.progress = position.pct;
                        stat.progressClock = position.clock;
                    }
                    perBook.set(title, stat);

                    // 不在这里截断：卡片要显示「还有 N 条」，截断在渲染层做（renderHighlights）
                    const entry: ReadingDayBook = { title, seconds, highlights };
                    if (meta?.author) entry.author = meta.author;
                    if (meta?.cover) entry.cover = meta.cover;
                    if (position) entry.progress = position.pct;
                    const description = descriptionOf(title);
                    if (description) entry.description = description;
                    if (sessions.length > 0) {
                        const ordered = [...sessions].sort((a, b) => a.startMs - b.startMs);
                        const latestEnd = Math.max(...ordered.map((s) => s.startMs + s.seconds * 1000));
                        entry.lastReadAt = clampToBeijingDay(date, latestEnd);
                        entry.intervals = ordered.map((s) => formatSessionInterval(date, s.startMs, s.seconds));
                    }
                    return entry;
                })
                .sort((a, b) => b.seconds - a.seconds || a.title.localeCompare(b.title));
            const daySeconds = books.reduce((sum, b) => sum + b.seconds, 0);
            const dayLastReadAt = books.reduce<number | undefined>(
                (max, b) => (typeof b.lastReadAt === 'number' ? (max === undefined ? b.lastReadAt : Math.max(max, b.lastReadAt)) : max),
                undefined
            );
            totalSeconds += daySeconds;
            const dayEntry: ReadingDay = { date, seconds: daySeconds, books };
            if (dayLastReadAt !== undefined) dayEntry.lastReadAt = dayLastReadAt;
            return dayEntry;
        })
        .filter((day) => day.books.length > 0)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    // 4.5) 每日推算进度：只有 position 那个点是真的（覆盖式快照，无历史），其余按累计时长分摊。
    //      按日期升序累加，最后一天累计 = 该书总秒数 → 必然等于最终 progress（单测断言这条性质）。
    const cumByTitle = new Map<string, number>();
    for (const day of [...days].reverse()) {
        for (const book of day.books) {
            const total = perBook.get(book.title)?.seconds ?? 0;
            const cum = (cumByTitle.get(book.title) ?? 0) + book.seconds;
            cumByTitle.set(book.title, cum);
            if (typeof book.progress !== 'number' || total <= 0) continue;
            book.progressEst =
                cum >= total ? book.progress : Math.min(book.progress, Math.round((book.progress * cum) / total));
        }
    }

    // 5) 每本累计（时长降序）
    const books: ReadingBookSummary[] = [...perBook.values()]
        .map((stat) => {
            const row: ReadingBookSummary = {
                title: stat.title,
                seconds: stat.seconds,
                days: stat.days.size
            };
            if (stat.author) row.author = stat.author;
            if (stat.cover) row.cover = stat.cover;
            if (stat.progress !== undefined) row.progress = stat.progress;
            const description = descriptionOf(stat.title);
            if (description) row.description = description;
            return row;
        })
        .sort((a, b) => b.seconds - a.seconds || a.title.localeCompare(b.title));

    if (droppedDates > 0) warnings.push(`丢弃 ${droppedDates} 条日期越界或缺少日期的记录`);
    if (unmappedNotes > 0) warnings.push(`${unmappedNotes} 条笔记没有 payload.book_id，未进划线`);
    if (droppedShortCards > 0) warnings.push(`忽略 ${droppedShortCards} 张当日不足 ${MIN_DAY_SECONDS / 60} 分钟的卡片`);

    return {
        generatedAt: now.toISOString(),
        source: READING_SOURCE,
        totals: { seconds: totalSeconds, days: days.length, books: books.length },
        books,
        days,
        warnings
    };
}

/** 空结构哨兵：reading.json 缺失或同步失败时页面显示空态，不让构建挂。 */
export function emptyReadingData(now: Date = new Date()): ReadingData {
    return {
        generatedAt: now.toISOString(),
        source: READING_SOURCE,
        totals: { seconds: 0, days: 0, books: 0 },
        books: [],
        days: [],
        warnings: []
    };
}

/** 连续阅读天数（按北京时间；最近一天是今天或昨天都能接上）。 */
export function readingStreak(days: ReadingDay[], today = new Date()): number {
    if (days.length === 0) return 0;
    const todayIso = beijingToday(today);
    const first = days[0].date;
    let cursor: string | null = first === todayIso ? todayIso : first === shiftIsoDate(todayIso, -1) ? first : null;
    if (!cursor) return 0;
    let streak = 0;
    for (const day of days) {
        if (day.date !== cursor) break;
        streak += 1;
        cursor = shiftIsoDate(cursor, -1);
    }
    return streak;
}
