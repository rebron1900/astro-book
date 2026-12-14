import exifr from 'exifr';
import { describe, expect, it } from 'vitest';
import { extractXmpTags, mergeTags, splitHierarchicalTag } from '../../src/lib/photos/xmp';

/** 构造一张只含标准 XMP APP1 段的最小 JPEG（与真实 Lightroom 输出同一结构）。 */
function xmpJpeg(packet: string): Buffer {
    const header = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'utf8');
    const body = Buffer.from(packet, 'utf8');
    const length = body.length + header.length + 2;
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, length >> 8, length & 0xff]), header, body]);
    return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff, 0xd9])]);
}

const LIGHTROOM_XMP = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about=""
 xmlns:dc="http://purl.org/dc/elements/1.1/"
 xmlns:lr="http://ns.adobe.com/lightroom/1.0/"
 xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">
<dc:subject><rdf:Bag><rdf:li>海边</rdf:li><rdf:li>日落</rdf:li></rdf:Bag></dc:subject>
<photoshop:Keywords><rdf:Bag><rdf:li>关键词一</rdf:li></rdf:Bag></photoshop:Keywords>
<lr:weightedFlatSubject><rdf:Bag><rdf:li>摄影</rdf:li></rdf:Bag></lr:weightedFlatSubject>
<lr:hierarchicalSubject><rdf:Bag><rdf:li>旅行|海边</rdf:li></rdf:Bag></lr:hierarchicalSubject>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

describe('XMP 标签提取', () => {
    it('真实 exifr.parse 能从小写/驼峰键名里提出标准 Lightroom 标签', async () => {
        const parsed = (await exifr.parse(xmpJpeg(LIGHTROOM_XMP), {
            xmp: true,
            gps: true,
            translateValues: true
        })) as Record<string, unknown>;
        expect(parsed).toBeTruthy();
        // exifr 实际输出：subject / Keywords / weightedFlatSubject / hierarchicalSubject
        expect(Object.keys(parsed)).toEqual(expect.arrayContaining(['subject', 'Keywords', 'weightedFlatSubject', 'hierarchicalSubject']));
        expect(extractXmpTags(parsed)).toEqual(['海边', '日落', '关键词一', '摄影', '旅行']);
    });

    it('兼容大小写、驼峰与命名空间键名', () => {
        expect(extractXmpTags({ Subject: ['海边'], Keywords: ['旅行'], WeightedFlatSubject: ['摄影'], HierarchicalSubject: ['地点|海边'] })).toEqual([
            '海边',
            '旅行',
            '摄影',
            '地点'
        ]);
        expect(extractXmpTags({ 'dc:subject': ['海边'], 'photoshop:Keywords': ['旅行'], 'lr:weightedFlatSubject': ['摄影'], 'lr:hierarchicalSubject': ['地点|海边'] })).toEqual([
            '海边',
            '旅行',
            '摄影',
            '地点'
        ]);
    });

    it('层级标签按 | 拆词并逐段清洗', () => {
        expect(splitHierarchicalTag(' 地点| 海边 |')).toEqual(['地点', '海边']);
        expect(splitHierarchicalTag('单标签')).toEqual(['单标签']);
    });

    it('单标签截断到 32 字符、最多保留 10 个', () => {
        const tags = mergeTags([`${'长'.repeat(40)}`, ...Array.from({ length: 12 }, (_, i) => `t${i}`)]);
        expect(tags[0]).toHaveLength(32);
        expect(tags).toHaveLength(10);
    });

    it('缺失或非法字段安全返回空数组', () => {
        expect(extractXmpTags(null)).toEqual([]);
        expect(extractXmpTags({ Subject: 42 as unknown as string })).toEqual([]);
        expect(extractXmpTags({ Keywords: ['', '   '] })).toEqual([]);
    });
});
