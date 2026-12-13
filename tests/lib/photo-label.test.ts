import { describe, expect, it } from 'vitest';

import {
    LABEL_BASE_FONT,
    LABEL_COMPACT_SCALE,
    LABEL_HEIGHT_ONE_LINE,
    LABEL_HEIGHT_TWO_LINES,
    LABEL_HIDE_RATIO,
    labelCamera
} from '../../src/lib/photos/label-scale';

const ROOM_DESKTOP = 64 + 114; // LABEL_BAND + islandGap（272px 瓦片）
const ROOM_MOBILE = 64 + 84; // 200px 瓦片

const naturalHeight = (compact: boolean) =>
    (compact ? LABEL_HEIGHT_ONE_LINE : LABEL_HEIGHT_TWO_LINES) * LABEL_BASE_FONT;

describe('分组标题缩放（labelCamera）', () => {
    it('1:1 保持原字号，标题不反向放大', () => {
        const camera = labelCamera(1, ROOM_DESKTOP);
        expect(camera.compact).toBe(false);
        expect(camera.ratio).toBeCloseTo(1, 5);
        expect(camera.world).toBeCloseTo(1, 5);
        expect(camera.gap).toBeCloseTo(12, 5);
    });

    it('缩放越小标题越小，且不会随缩放反向变大', () => {
        let previous = 0;
        for (const scale of [0.05, 0.1, 0.2, 0.4, 0.6, 1, 1.6]) {
            const camera = labelCamera(scale, ROOM_DESKTOP);
            expect(camera.ratio).toBeGreaterThanOrEqual(previous - 1e-6);
            expect(camera.world * scale).toBeCloseTo(camera.ratio, 5);
            previous = camera.ratio;
        }
    });

    it('标题高度 + 与照片间距始终不超过行间距留给它的空间（桌面与手机）', () => {
        for (const room of [ROOM_DESKTOP, ROOM_MOBILE]) {
            for (let scale = 0.04; scale <= 2; scale += 0.01) {
                const camera = labelCamera(scale, room);
                if (camera.ratio < LABEL_HIDE_RATIO) continue;
                const heightScreen = naturalHeight(camera.compact) * camera.ratio;
                const gapScreen = camera.gap * scale;
                // 94% 的安全余量之外不允许再占用更多行距
                expect(heightScreen + gapScreen).toBeLessThanOrEqual(room * scale + 1e-6);
            }
        }
    });

    it('小缩放切换为单行（隐藏张数 / 排序），正常缩放恢复两行', () => {
        expect(labelCamera(LABEL_COMPACT_SCALE - 0.01, ROOM_DESKTOP).compact).toBe(true);
        expect(labelCamera(LABEL_COMPACT_SCALE, ROOM_DESKTOP).compact).toBe(false);
        expect(labelCamera(1, ROOM_DESKTOP).compact).toBe(false);
    });

    it('极端缩放下比例不会变成负数，并提供隐藏阈值', () => {
        for (const scale of [0.001, 0.005, 0.01, 0.02]) {
            const camera = labelCamera(scale, ROOM_MOBILE);
            expect(Number.isFinite(camera.ratio)).toBe(true);
            expect(camera.ratio).toBeGreaterThanOrEqual(0);
            expect(camera.ratio).toBeLessThan(LABEL_HIDE_RATIO);
        }
    });
});
