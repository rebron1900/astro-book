/**
 * Motion Photo / Live Photo 的纯字节逻辑（零 DOM 依赖，可在 Node 单测）。
 *
 * 口径对齐 Afilmory：
 * - 标准 ContainerDirectory：读 `Semantic="MotionPhoto"` 项的 `Length`，
 *   `offset = 文件大小 − Length`；主图与视频之间可能还有 GainMap / padding，不能假设紧邻。
 * - 旧 MicroVideo 格式：`MicroVideoOffset` 有两种历史解读（距文件尾 / 绝对偏移），两种都试。
 * - 视频段至少 8KB 且前 32 字节含 `ftyp` 才算有效；三星样本的视频段尾部混有 80 字节
 *   SEFT 垃圾，提取时按 MP4 盒结构裁掉。
 */
import type { PhotoVideo } from './types';

export interface MotionCandidate {
    offset: number;
    size: number;
    presentationTimestamp?: number;
}

export const MOTION_MIN_BYTES = 8 * 1024;
export const MOTION_FTYP_SCAN_BYTES = 32;

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
    if (offset < 0 || offset + length > bytes.length) return '';
    let out = '';
    for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i]);
    return out;
}

/** 读取对象字段：先精确匹配，再按 `ns:Name` 的本地名做大小写不敏感匹配。 */
function fieldOf(raw: Record<string, unknown>, names: string[]): unknown {
    for (const name of names) {
        if (Object.prototype.hasOwnProperty.call(raw, name)) return raw[name];
    }
    const wanted = new Set(names.map((name) => name.toLowerCase()));
    for (const [key, value] of Object.entries(raw)) {
        const lower = key.toLowerCase();
        const local = lower.includes(':') ? lower.slice(lower.lastIndexOf(':') + 1) : lower;
        if (wanted.has(lower) || wanted.has(local)) return value;
    }
    return undefined;
}

function firstNumber(value: unknown): number | undefined {
    if (Array.isArray(value)) return firstNumber(value[0]);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value);
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

function validCandidate(fileSize: number, offset: number, size: number): boolean {
    return (
        Number.isFinite(fileSize) &&
        fileSize > 0 &&
        Number.isInteger(offset) &&
        Number.isInteger(size) &&
        offset >= 0 &&
        size > 0 &&
        offset + size <= fileSize
    );
}

function directoryItems(raw: Record<string, unknown>): Record<string, unknown>[] {
    const directory = fieldOf(raw, ['Directory', 'ContainerDirectory', 'Container:Directory']);
    if (!Array.isArray(directory)) return [];
    const items: Record<string, unknown>[] = [];
    for (const entry of directory) {
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const inner = record.Item ?? record.item;
        if (inner && typeof inner === 'object') items.push(inner as Record<string, unknown>);
        else items.push(record);
    }
    return items;
}

/**
 * 从 exifr 的解析结果里推导所有可能的 Motion Photo 视频段候选。
 * 顺序即优先级；真正是否有效还要交给 `hasFtyp` 验证。
 */
export function motionCandidatesFromRaw(raw: Record<string, unknown> | null | undefined, fileSize: number): MotionCandidate[] {
    if (!raw || typeof raw !== 'object' || !Number.isFinite(fileSize) || fileSize <= 0) return [];
    const candidates: MotionCandidate[] = [];
    const timestampRaw =
        firstNumber(fieldOf(raw, ['MotionPhotoPresentationTimestampUs', 'MicroVideoPresentationTimestampUs'])) ??
        firstNumber(fieldOf(raw, ['PresentationTimestampUs']));

    // 1) 标准 ContainerDirectory
    for (const item of directoryItems(raw)) {
        const semantic = String(fieldOf(item, ['Semantic']) ?? '').toLowerCase();
        if (semantic !== 'motionphoto') continue;
        const length = firstNumber(fieldOf(item, ['Length']));
        if (length === undefined) continue;
        const offset = fileSize - length;
        if (!validCandidate(fileSize, offset, length)) continue;
        candidates.push({
            offset,
            size: length,
            ...(timestampRaw !== undefined && timestampRaw >= 0 ? { presentationTimestamp: timestampRaw } : {})
        });
    }

    // 2) 旧 MicroVideo + MicroVideoOffset：距文件尾 / 绝对偏移两种解读都试
    const microVideo = fieldOf(raw, ['MicroVideo', 'MicroVideoVersion']);
    const microOffset = firstNumber(fieldOf(raw, ['MicroVideoOffset']));
    const legacyFlag = microVideo === true || microVideo === 1 || microVideo === '1';
    if (legacyFlag && microOffset !== undefined && microOffset > 0 && microOffset < fileSize) {
        // 解读 A：offset 距文件尾（标准旧格式）；解读 B：offset 是绝对起点，视频切到文件尾
        const options = [
            { offset: fileSize - microOffset, size: microOffset },
            { offset: microOffset, size: fileSize - microOffset }
        ];
        for (const option of options) {
            if (!validCandidate(fileSize, option.offset, option.size)) continue;
            if (candidates.some((item) => item.offset === option.offset && item.size === option.size)) continue;
            candidates.push({
                ...option,
                ...(timestampRaw !== undefined && timestampRaw >= 0 ? { presentationTimestamp: timestampRaw } : {})
            });
        }
    }

    return candidates;
}

/** 视频段前 32 字节内必须出现 `ftyp`。 */
export function hasFtyp(bytes: Uint8Array, scanBytes: number = MOTION_FTYP_SCAN_BYTES): boolean {
    const limit = Math.min(bytes.length - 4, Math.max(scanBytes - 4, 0));
    for (let i = 0; i <= limit; i += 1) {
        if (bytes[i] === 0x66 && bytes[i + 1] === 0x74 && bytes[i + 2] === 0x79 && bytes[i + 3] === 0x70) return true;
    }
    return false;
}

/** 候选切片是否达到最低大小并带有 ftyp 头。 */
export function isValidMotionSegment(bytes: Uint8Array): boolean {
    return bytes.length >= MOTION_MIN_BYTES && hasFtyp(bytes);
}

/**
 * 按顶层 MP4 盒结构算出有效结尾（裁掉尾随垃圾，例如三星样本的 SEFT）。
 * 首盒必须是 ftyp；遇到截断/非法盒就停在最后一个完整盒。
 */
export function mp4BoxEnd(bytes: Uint8Array): number {
    if (bytes.length < 8) return bytes.length;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    let firstType = '';
    for (;;) {
        if (pos + 8 > bytes.length) break;
        const rawSize = view.getUint32(pos, false);
        const type = asciiAt(bytes, pos + 4, 4);
        let size = rawSize;
        let header = 8;
        if (rawSize === 1) {
            if (pos + 16 > bytes.length) break;
            const big = view.getBigUint64(pos + 8, false);
            if (big > BigInt(Number.MAX_SAFE_INTEGER)) break;
            size = Number(big);
            header = 16;
        } else if (rawSize === 0) {
            size = bytes.length - pos;
        }
        if (size < header || pos + size > bytes.length) break;
        if (pos === 0) firstType = type;
        pos += size;
    }
    return firstType === 'ftyp' && pos > 0 ? pos : bytes.length;
}

export function isMotionPhotoVideo(video: PhotoVideo | null | undefined): video is Extract<PhotoVideo, { type: 'motion-photo' }> {
    return Boolean(video && video.type === 'motion-photo' && Number.isFinite(video.offset) && video.offset >= 0);
}
