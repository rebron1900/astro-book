import { describe, expect, it } from 'vitest';

import {
    LABEL_FONT_STEP,
    LABEL_GAP_STEP,
    labelDomDiff,
    labelStyleFor
} from '../../src/lib/client/photo-canvas/label-style';

/** 与 index.ts 的 LABEL_ROOM 一致：群岛标题带 + 行间距（世界坐标） */
const ROOM = 56 + 260;

describe('逐帧标题样式决策', () => {
    it('1:1 缩放是完整两行、基准字号、12px 间距', () => {
        const style = labelStyleFor(1, ROOM);
        expect(style.detail).toBe('full');
        expect(style.fontSize).toBe(11.75);
        expect(style.gap).toBe(12);
    });

    it('低于 compact 阈值只留分组名', () => {
        expect(labelStyleFor(0.3, ROOM).detail).toBe('compact');
    });

    it('极小缩放整体隐藏（off）', () => {
        expect(labelStyleFor(0.01, ROOM).detail).toBe('off');
    });

    it('字号量化到 0.25px、间距量化到 0.5px', () => {
        for (const scale of [0.05, 0.12, 0.2, 0.37, 0.5, 0.73, 1, 1.6, 2.4]) {
            const style = labelStyleFor(scale, ROOM);
            expect(Math.round(style.fontSize / LABEL_FONT_STEP)).toBeCloseTo(style.fontSize / LABEL_FONT_STEP, 6);
            expect(Math.round(style.gap / LABEL_GAP_STEP)).toBeCloseTo(style.gap / LABEL_GAP_STEP, 6);
            expect(style.fontSize).toBeGreaterThanOrEqual(0);
            expect(style.gap).toBeGreaterThanOrEqual(0);
        }
    });

    it('量化把缩放中的写样式次数压下来：相邻帧多半判定为「没变」', () => {
        // 模拟一次 60 帧、缩放从 1 收到 0.8 的滚轮过程
        let changes = 0;
        let prev = labelStyleFor(1, ROOM);
        for (let index = 1; index <= 60; index += 1) {
            const next = labelStyleFor(1 - (index * 0.2) / 60, ROOM);
            if (labelDomDiff(prev, next).fontSize) changes += 1;
            prev = next;
        }
        expect(changes).toBeGreaterThan(0);
        // 未量化时每帧都会变（60 次），量化后应明显少于此
        expect(changes).toBeLessThan(30);
    });

    it('labelDomDiff：档位 / 字号 / 间距各自独立判定', () => {
        const base = labelStyleFor(1, ROOM);
        expect(labelDomDiff(null, base)).toEqual({ detail: true, fontSize: true, gap: true });
        expect(labelDomDiff(base, { ...base })).toEqual({ detail: false, fontSize: false, gap: false });
        // 只改档位：不许连带重写字号
        expect(labelDomDiff(base, { ...base, detail: 'compact' })).toEqual({
            detail: true,
            fontSize: false,
            gap: false
        });
        // 只改间距：不许触发任何自定义属性 / data 属性写入
        expect(labelDomDiff(base, { ...base, gap: base.gap + LABEL_GAP_STEP })).toEqual({
            detail: false,
            fontSize: false,
            gap: true
        });
        expect(labelDomDiff(base, { ...base, fontSize: base.fontSize + LABEL_FONT_STEP })).toEqual({
            detail: false,
            fontSize: true,
            gap: false
        });
    });
});
