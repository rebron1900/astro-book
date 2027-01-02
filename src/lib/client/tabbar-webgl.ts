/**
 * 底部工具栏液态玻璃透镜（按需 WebGL2，零 React、零 @ui-sdk/*）。
 *
 * 着色器与光学/物理常数出处（MIT License）：
 * - `https://github.com/unzoid/liquid-glass`
 * - `https://github.com/bilalgursen/liquid-glass`
 * 参考：https://liquidglass.onemorethink.dev/docs/tab-bar
 * 完整版权声明与 MIT 授权正文见仓库 `LICENSES/liquid-glass-MIT.txt`。
 * 适用于下列 `TAB_LENS_VERT` / `TAB_LENS_FRAG` 与 `FROSTED` / `TAB_BAR` 常数。
 *
 * 性能与正确性取舍：
 * 1. 平时滚动完全走轻 CSS 磨砂 + 静止激活胶囊（.bk-glide），WebGL 画布 opacity 0，不开 rAF、
 *    不做任何 DOM 采样；scroll 监听只在按住手势期间临时挂载，松手即移除；
 * 2. 去双影：uBack 只含「页面采样色块 + 离屏 blur 后的磨砂底栏底色」，绝不画图标；
 *    uFront 只含一层主题强调色图标/文字（直接取 DOM SVG 序列化绘制），着色器内按 1.16× 放大弯曲；
 *    透镜外区域 WebGL 输出 alpha 0，显示原生 DOM 图标，清晰且无双影；
 * 3. CORS 安全：uBack 用网格采样的 computed backgroundColor/color 绘制色块与淡色文字纹理，
 *    不把跨域 <img> 画上 backC，从根上避免 canvas 被污染导致 texImage2D SecurityError；
 * 4. 降级：无 WebGL2 / data-bk-lite=on / prefers-reduced-transparency / prefers-reduced-motion 时
 *    干净退回纯 CSS 液态磨砂 + 静止激活胶囊 + 原生点击/View Transitions 跳转。
 */

export const TAB_BAR = {
    lift: 16,
    magnify: 0.16,
    hang: 0.22,
    near: 8,
    pull: 32
} as const;

export const FROSTED = {
    light: {
        faceLight: [0.198, 0.099, 0.38, 0.3] as const,
        lightDir: [-0.35, -0.94] as const,
        faceAim: 0.35
    },
    dark: {
        faceLight: [0.275, 0.0825, 0.46, 0.0] as const,
        lightDir: [-0.35, -0.94] as const,
        faceAim: 0.35
    }
} as const;

/** 静止激活胶囊底色：浅色 6.5% 黑，深色 14% 白（与着色器 restAlpha 分支一致）。 */
export const restPillColor = (isDark: boolean): string => (isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.065)');

/** 两端橡皮筋映射：0..maxIndex 内线性，超出后 tanh 压缩，防止拖飞。 */
export function softEdge(value: number, maxIndex: number): number {
    if (maxIndex <= 0) return 0;
    if (value >= 0 && value <= maxIndex) return value;
    const edge = value < 0 ? 0 : maxIndex;
    return edge + 0.35 * Math.tanh((value - edge) / 0.55);
}

/** 由手指 clientX 求连续槽位（含两端弹性），pad 与 .bk-tabs 的 0.25rem 内边距一致。 */
export function posFromClientX(clientX: number, rectLeft: number, barWidth: number, count: number, pad = 4): number {
    if (count <= 0) return 0;
    const slotW = (barWidth - pad * 2) / count;
    if (slotW <= 0) return 0;
    return softEdge((clientX - rectLeft - pad) / slotW - 0.5, count - 1);
}

export interface SpringSpec {
    stiffness: number;
    damping: number;
}

/** 由半周期 hang（秒）与阻尼比 ζ 计算弹簧刚度/阻尼（k = ω²，c = 2ζω）。 */
export function springFromHang(hangSeconds: number, dampingRatio: number): SpringSpec {
    const omega = Math.PI / Math.max(0.05, hangSeconds);
    return { stiffness: omega * omega, damping: 2 * dampingRatio * omega };
}

/** 半隐式欧拉弹簧单步（供单测与 rAF 循环共用）。 */
export function stepSpring(current: number, velocity: number, target: number, spec: SpringSpec, dt: number): [number, number] {
    const stepDt = Math.min(Math.max(dt, 0), 0.032);
    const acceleration = spec.stiffness * (target - current) - spec.damping * velocity;
    const nextVelocity = velocity + acceleration * stepDt;
    return [current + nextVelocity * stepDt, nextVelocity];
}

export const TAB_LENS_VERT = `#version 300 es
      out vec2 vUv;
      void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

export const TAB_LENS_FRAG = `#version 300 es
      precision highp float;
      in vec2 vUv; out vec4 fragColor;
      uniform sampler2D uBack, uFront;
      uniform vec2 uSize, uCenter, uHalf, uLightDir;
      uniform float uCssPx, uDevicePx, uFaceAim;
      uniform vec4 uTab, uFaceLight;
      vec2 toUv(vec2 p) { return vec2(p.x / uSize.x, p.y / uSize.y); }
      vec3 backdrop(vec2 uv) { return textureLod(uBack, clamp(uv, 0.0, 1.0), 0.0).rgb; }
      float tabProfile(float within, float band) { float t = clamp(within / max(band, 1e-4), 0.0, 1.0); return 1.0 - sqrt(t * (2.0 - t)); }
      float faceCover(float d, float px) { return 1.0 - smoothstep(-0.8 * px, 0.8 * px, d); }
      float faceLine(float d, float width, float px) { float line = 7.0 * (faceCover(d - width * 0.173, px) + faceCover(d - width * 0.827, px)) + 16.0 * faceCover(d - width * 0.5, px); return max(line / 30.0 - faceCover(d, px), 0.0); }
      float faceEdge(float x) { float a = abs(x) * 0.70710678; float t = 1.0 + a * (0.278393 + a * (0.230389 + a * (0.000972 + a * 0.078108))); float t2 = t * t; return 0.5 * (1.0 + sign(x) * (1.0 - 1.0 / (t2 * t2))); }
      float faceLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
      vec3 faceFinish(vec3 seen, vec2 n, float d, float px, vec2 light, float follow) {
        if (d <= -18.0 || follow < 0.0) return seen;
        float depth = max(-d, 0.0);
        vec2 from = normalize(mix(vec2(0.0, -1.0), uLightDir, follow) + vec2(1e-4, 0.0));
        float facing = follow > 0.0 ? dot(n, from) : -n.y; float flank = 1.0 - abs(facing);
        float bump = depth < 7.0 ? smoothstep(0.0, 7.0, depth) : 1.0 - smoothstep(7.0, 18.0, depth);
        seen *= 1.0 - 0.019 * (max(facing, 0.0) * bump + flank * (1.0 - smoothstep(5.0, 17.0, depth)));
        float shine = abs(facing * facing * facing); shine *= mix(1.0, facing > 0.0 ? 2.8 : 0.6, follow);
        seen += (1.0 - seen) * light.y * shine * max(1.0 - depth / 6.0, 0.0);
        return min(seen + light.x * shine * faceLine(-d, 1.02, px) / max(faceCover(d, px), 1e-4), vec3(1.0));
      }
      float faceHairline(vec3 page, vec2 n, float d, float px, vec2 dark) { return faceLine(d, 0.85, px) * min(dark.x * mix(dark.y, 1.0, 1.0 - abs(n.y)) / max(faceLuma(page), 0.35), 0.9); }
      vec3 tabField(vec2 p, vec2 h) { float r = min(h.x, h.y); vec2 v = p - clamp(p, r - h, h - r); float l = length(v); return vec3(l > 1e-4 ? v / l : vec2(0.0, -1.0), l - r); }
      vec2 tabUv(vec2 p) { return toUv(uCenter + p * uCssPx); }
      vec3 tabSeen(vec2 p, vec2 h) {
        vec3 f = tabField(p, h); if (f.z >= 0.0) return backdrop(tabUv(p));
        float within = -f.z; float size = 2.0 * min(h.x, h.y);
        float inner = min(60.0, 0.15 * size) * uTab.x * tabProfile(within, min(0.1 * size, 20.0) * uTab.x);
        float below = 9.0 * uTab.y * tabProfile(within + inner, 36.0);
        vec3 ground = backdrop(tabUv(p + f.xy * (below * uTab.x - inner)));
        float material = 0.2 * size * uTab.x * tabProfile(within, 0.16 * size);
        float content = 17.5 * uTab.x * tabProfile(within + material, 11.2);
        vec4 label = textureLod(uFront, clamp(tabUv((p - f.xy * (material + content)) / max(uTab.z, 1e-3)), 0.0, 1.0), 0.0);
        label.rgb = min(label.rgb + label.a * uTab.w * 0.62 * max(ground - 0.06, 0.0), vec3(label.a));
        return label.rgb + ground * (1.0 - label.a);
      }
      vec3 tabLens(vec2 p) {
        vec2 h = uHalf / uCssPx; float px = uDevicePx / uCssPx; vec3 f = tabField(p, h); vec2 n = f.xy; float depth = max(-f.z, 0.0); vec3 seen = tabSeen(p, h);
        if (depth < 14.0) {
          vec2 way = mat2(-0.258819, 0.965926, 0.965926, 0.258819) * n * (2.0 * min(h.x, h.y) * uTab.x / 57.0);
          vec3 w1 = tabSeen(p + way, h), c1 = tabSeen(p - way, h), w2 = tabSeen(p + 2.0 * way, h), c2 = tabSeen(p - 2.0 * way, h), w3 = tabSeen(p + 3.0 * way, h), c3 = tabSeen(p - 3.0 * way, h);
          vec3 parted = vec3((w1.r + 2.0 * w2.r + 3.0 * w3.r) / 6.0, (3.0 * seen.g + 2.0 * (w1.g + c1.g) + w2.g + c2.g) / 9.0, (c1.b + 2.0 * c2.b + 3.0 * c3.b) / 6.0);
          seen = mix(seen, parted, (1.0 - depth / 14.0) * smoothstep(0.0, px, depth) * uTab.x);
        }
        return seen;
      }
      void main() {
        vec2 pos = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y);
        vec2 p = pos - uCenter; vec2 h = uHalf; float px = uDevicePx;
        vec3 f = tabField(p, h); vec2 n = f.xy; float d = f.z; float cover = faceCover(d, px); float dark = 0.0;
        if (cover < 1.0) {
          float sigma = mix(1.0, 3.0, uTab.x); float drop = tabField(p - vec2(0.0, 8.0), h).z;
          dark = 0.1 * uTab.x * (faceEdge((drop + 4.0) / sigma) - faceEdge(drop / sigma));
          dark += min((1.45 + 0.6 * abs(n.y)) * faceHairline(backdrop(toUv(pos)), n, d, px, uFaceLight.zw), 0.95) * uTab.x * (1.0 - dark);
        }
        if (cover <= 0.0) { fragColor = vec4(0.0, 0.0, 0.0, dark); return; }
        vec3 seen = tabLens(p); float depth = max(-d, 0.0); float weight = uTab.x * (1.0 - smoothstep(0.16, 0.4, depth / min(h.x, h.y)));
        if (weight > 0.0) {
          vec3 lit = faceFinish(seen, n, d, px, uFaceLight.xy, uFaceAim);
          lit *= 1.0 - min(faceLine(-d, px * 0.9, px) / max(cover, 1e-4), 1.0) * mix(0.16, 0.07 * (1.0 - abs(n.y)), uTab.w);
          seen = mix(seen, lit, weight);
        }
        float restAlpha = 1.0 - smoothstep(0.05, 0.55, uTab.x);
        if (restAlpha > 0.0) {
          vec3 pillTint = uTab.w > 0.5 ? vec3(1.0) : vec3(0.0);
          seen = mix(seen, pillTint, (uTab.w > 0.5 ? 0.14 : 0.065) * restAlpha);
        }
        fragColor = vec4(seen * cover, cover + dark * (1.0 - cover));
      }`;

const PAD_X = 36;
const PAD_Y = 40;
const BAR_PAD = 4;
const BACK_PAINT_COOLDOWN_MS = 450;
const BACK_GRID_COLS = 6;
const BACK_GRID_ROWS = 2;

const matchesMedia = (query: string): boolean => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;

let cachedWebgl2Available: boolean | null = null;

/** WebGL2 可用性探测（探测后立即归还上下文，不占浏览器上下文配额）。 */
function hasWebgl2(): boolean {
    if (cachedWebgl2Available !== null) return cachedWebgl2Available;
    try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2');
        cachedWebgl2Available = Boolean(gl);
        if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
        cachedWebgl2Available = false;
    }
    return cachedWebgl2Available;
}

/** 底栏是否可启用 WebGL2 透镜（排除降级/减少透明度/减少动效/桌面隐藏态）。 */
export function canUseTabWebgl(nav?: HTMLElement): boolean {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (document.documentElement.dataset.bkLite === 'on') return false;
    if (matchesMedia('(prefers-reduced-transparency: reduce)') || matchesMedia('(prefers-reduced-motion: reduce)')) return false;
    if (nav && (getComputedStyle(nav).display === 'none' || nav.getClientRects().length === 0)) return false;
    return hasWebgl2();
}

export interface TabWebglHandle {
    supported: boolean;
    /** 换页/隐藏前取消未完结手势并停掉 rAF，保留持久化 WebGL 上下文供下次复用。 */
    suspend: () => void;
    resume: () => void;
    destroy: () => void;
}

const handlesByNav = new WeakMap<HTMLElement, TabWebglHandle>();

const NOOP_HANDLE: TabWebglHandle = {
    supported: false,
    suspend: () => {},
    resume: () => {},
    destroy: () => {}
};

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('webgl2 createShader failed');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const info = gl.getShaderInfoLog(shader) || 'unknown compile error';
        gl.deleteShader(shader);
        throw new Error(info);
    }
    return shader;
}

interface Gesture {
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastT: number;
    moved: boolean;
}

interface IconSnapshot {
    cx: number;
    cy: number;
    size: number;
    label: string;
    lx: number;
    ly: number;
    font: string;
}

export function bindTabWebgl(nav: HTMLElement): TabWebglHandle {
    const existing = handlesByNav.get(nav);
    if (existing) {
        existing.resume();
        return existing;
    }
    if (!canUseTabWebgl(nav)) return NOOP_HANDLE;

    const canvas = document.createElement('canvas');
    canvas.className = 'bk-tab-gl';
    canvas.setAttribute('aria-hidden', 'true');
    const rawGl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!rawGl) return NOOP_HANDLE;
    const gl: WebGL2RenderingContext = rawGl;

    const uniformNames = ['uBack', 'uFront', 'uSize', 'uCenter', 'uHalf', 'uCssPx', 'uDevicePx', 'uLightDir', 'uTab', 'uFaceLight', 'uFaceAim'] as const;
    type UniformName = (typeof uniformNames)[number];
    let prog: WebGLProgram | null = null;
    let uniforms: Partial<Record<UniformName, WebGLUniformLocation | null>> = {};
    let texBack: WebGLTexture | null = null;
    let texFront: WebGLTexture | null = null;
    let vao: WebGLVertexArrayObject | null = null;

    const deleteGlResources = (): void => {
        if (texBack) gl.deleteTexture(texBack);
        if (texFront) gl.deleteTexture(texFront);
        if (vao) gl.deleteVertexArray(vao);
        if (prog) gl.deleteProgram(prog);
        texBack = null;
        texFront = null;
        vao = null;
        prog = null;
        uniforms = {};
    };

    const makeTexture = (): WebGLTexture | null => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return tex;
    };

    /** 创建（或 context restored 后重建）全部 GL 资源；失败时清理半成品并返回 false。 */
    const createGlResources = (): boolean => {
        let nextProg: WebGLProgram | null = null;
        let nextTexBack: WebGLTexture | null = null;
        let nextTexFront: WebGLTexture | null = null;
        let nextVao: WebGLVertexArrayObject | null = null;
        try {
            const vert = compileShader(gl, gl.VERTEX_SHADER, TAB_LENS_VERT);
            const frag = compileShader(gl, gl.FRAGMENT_SHADER, TAB_LENS_FRAG);
            nextProg = gl.createProgram();
            if (!nextProg) throw new Error('webgl2 createProgram failed');
            gl.attachShader(nextProg, vert);
            gl.attachShader(nextProg, frag);
            gl.linkProgram(nextProg);
            gl.deleteShader(vert);
            gl.deleteShader(frag);
            if (!gl.getProgramParameter(nextProg, gl.LINK_STATUS)) {
                throw new Error(gl.getProgramInfoLog(nextProg) || 'link failed');
            }
            gl.useProgram(nextProg);
            const nextUniforms: Partial<Record<UniformName, WebGLUniformLocation | null>> = {};
            for (const name of uniformNames) nextUniforms[name] = gl.getUniformLocation(nextProg, name);
            nextTexBack = makeTexture();
            nextTexFront = makeTexture();
            nextVao = gl.createVertexArray();

            prog = nextProg;
            uniforms = nextUniforms;
            texBack = nextTexBack;
            texFront = nextTexFront;
            vao = nextVao;
            return true;
        } catch {
            if (nextTexBack) gl.deleteTexture(nextTexBack);
            if (nextTexFront) gl.deleteTexture(nextTexFront);
            if (nextVao) gl.deleteVertexArray(nextVao);
            if (nextProg) gl.deleteProgram(nextProg);
            return false;
        }
    };

    if (!createGlResources()) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return NOOP_HANDLE;
    }

    nav.append(canvas);
    nav.dataset.bkGlTabs = 'on';

    const backC = document.createElement('canvas');
    const blurC = document.createElement('canvas');
    const frontC = document.createElement('canvas');

    let items: HTMLElement[] = [];
    let count = 5;
    let barW = 0;
    let barH = 0;
    let dpr = 1;
    let pos = 0;
    let posVel = 0;
    let targetPos = 0;
    let lift = 0;
    let liftVel = 0;
    let targetLift = 0;
    let velX = 0;
    let rafId = 0;
    let lastFrameT = 0;
    let lastBackPaintAt = 0;
    let lastBackPaintThemeSig = '';
    let lastBackPaintSizeKey = '';
    let hasPaintedBack = false;
    let backDirty = true;
    let gesture: Gesture | null = null;
    let scrollListening = false;
    let suspended = false;
    let destroyed = false;
    let contextLost = false;
    let suppressClick = false;
    let suppressTimer = 0;
    let awaitingClickUntil = 0;

    const liftSpring = springFromHang(TAB_BAR.hang, 0.82);
    // 临界阻尼（ζ=1）横移曲线：从静止起步单调滑向目标格，0 过冲、0 回拉
    const settlePosSpring = springFromHang(TAB_BAR.hang, 1.0);
    const followLiftSpring = springFromHang(TAB_BAR.hang * 0.75, 0.95);

    const readThemeSig = (): string => {
        const root = document.documentElement;
        return `${root.dataset.theme ?? root.getAttribute('data-theme') ?? ''}|${root.dataset.themeType ?? root.getAttribute('data-theme-type') ?? ''}`;
    };
    let lastThemeSig = readThemeSig();

    const isDarkTheme = (): boolean => {
        const root = document.documentElement;
        const type = root.dataset.themeType || root.getAttribute('data-theme-type');
        if (type) return type === 'dark';
        return root.classList.contains('dark') || (!root.classList.contains('light') && matchesMedia('(prefers-color-scheme: dark)'));
    };

    const accentColor = (): string => {
        const own = getComputedStyle(nav).getPropertyValue('--color-link').trim();
        return own || getComputedStyle(document.documentElement).getPropertyValue('--color-link').trim() || '#2563eb';
    };

    const activeIndex = (): number => {
        const idx = items.findIndex((item) => item.classList.contains('is-active'));
        if (idx >= 0) return idx;
        const fromDataset = Number.parseInt(nav.dataset.bkIndex ?? '0', 10);
        return Number.isFinite(fromDataset) ? Math.min(count - 1, Math.max(0, fromDataset)) : 0;
    };

    const refreshItems = (): void => {
        items = [...nav.querySelectorAll<HTMLElement>('.bk-tab')];
        count = Math.max(1, items.length);
        const rect = nav.getBoundingClientRect();
        barW = Math.round(rect.width || 0);
        barH = Math.round(rect.height || 0);
        dpr = Math.min(window.devicePixelRatio || 1, 2);
    };

    const svgImageCache = new Map<string, HTMLImageElement>();

    const iconImageFor = (svg: SVGElement, accent: string): HTMLImageElement | null => {
        if (typeof XMLSerializer === 'undefined' || typeof Image === 'undefined') return null;
        try {
            const clone = svg.cloneNode(true) as SVGElement;
            if (!clone.getAttribute('viewBox')) clone.setAttribute('viewBox', '0 0 24 24');
            clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            clone.setAttribute('width', '24');
            clone.setAttribute('height', '24');
            clone.setAttribute('color', accent);
            const serialized = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, accent);
            const key = `${accent}|${serialized}`;
            const cached = svgImageCache.get(key);
            if (cached) return cached;
            const image = new Image();
            image.decoding = 'async';
            image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
            if (svgImageCache.size > 48) svgImageCache.clear();
            svgImageCache.set(key, image);
            return image;
        } catch {
            return null;
        }
    };

    const collectIconSnapshots = (): { icons: Array<{ snapshot: IconSnapshot; image: HTMLImageElement | null }>; accent: string } => {
        const accent = accentColor();
        const rect = nav.getBoundingClientRect();
        const slotW = (barW - BAR_PAD * 2) / count;
        const entries: Array<{ snapshot: IconSnapshot; image: HTMLImageElement | null }> = [];
        items.forEach((item, i) => {
            const svg = item.querySelector('svg');
            const labelEl = item.querySelector<HTMLElement>('.bk-tab-label');
            const sr = svg?.getBoundingClientRect();
            const lr = labelEl?.getBoundingClientRect();
            const size = sr && sr.width >= 14 && sr.width <= 28 ? sr.width : 20;
            const cx = sr && rect.width > 0 ? sr.left - rect.left + sr.width / 2 + PAD_X : PAD_X + BAR_PAD + (i + 0.5) * slotW;
            const cy = sr && rect.height > 0 ? sr.top - rect.top + sr.height / 2 + PAD_Y : PAD_Y + barH * 0.36;
            const lx = lr && rect.width > 0 ? lr.left - rect.left + lr.width / 2 + PAD_X : cx;
            const ly = lr && rect.height > 0 ? lr.top - rect.top + lr.height / 2 + PAD_Y : PAD_Y + barH * 0.76;
            const label = labelEl?.textContent?.trim() || '';
            let font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
            if (labelEl) {
                const cs = getComputedStyle(labelEl);
                font = `${cs.fontWeight || '600'} ${cs.fontSize || '12px'} ${cs.fontFamily || 'sans-serif'}`;
            }
            const image = svg ? iconImageFor(svg, accent) : null;
            if (image && (!image.complete || image.naturalWidth === 0)) {
                image.addEventListener(
                    'load',
                    () => {
                        if (destroyed) return;
                        paintFront();
                        uploadFront();
                        if (lift > 0.01 || gesture) renderFrame();
                    },
                    { once: true }
                );
            }
            entries.push({ snapshot: { cx, cy, size, label, lx, ly, font }, image });
        });
        return { icons: entries, accent };
    };

    let snapshotsCache: ReturnType<typeof collectIconSnapshots> | null = null;

    /** uBack：页面色块 + 文字明暗纹理 + 离屏模糊磨砂底栏；零图标、零跨域图片。 */
    function paintBack(force = false): void {
        if (contextLost || gl.isContextLost() || barW < 4 || barH < 4) return;
        const now = performance.now();
        const themeSig = readThemeSig();
        const sizeKey = `${barW}x${barH}x${dpr}`;
        if (
            !force &&
            hasPaintedBack &&
            themeSig === lastBackPaintThemeSig &&
            sizeKey === lastBackPaintSizeKey &&
            now - lastBackPaintAt < BACK_PAINT_COOLDOWN_MS
        ) {
            return;
        }
        const W = barW + PAD_X * 2;
        const H = barH + PAD_Y * 2;
        const bw = Math.max(1, Math.round(W * dpr));
        const bh = Math.max(1, Math.round(H * dpr));
        backC.width = bw;
        backC.height = bh;
        blurC.width = bw;
        blurC.height = bh;
        const ctx = backC.getContext('2d');
        const bctx = blurC.getContext('2d');
        if (!ctx || !bctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const isDark = isDarkTheme();
        const root = document.documentElement;
        const rootBg = getComputedStyle(root).getPropertyValue('--body-background').trim();
        const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : '';
        const pageBg = bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' ? bodyBg : rootBg || (isDark ? '#181818' : '#ffffff');
        ctx.fillStyle = pageBg;
        ctx.fillRect(0, 0, W, H);

        // 轻量网格采样底栏背后（含 PAD 溢出区）元素的背景色与文字色，只读不写 DOM，不跨域污染画布
        if (typeof document.elementsFromPoint === 'function' && barW > 0) {
            const navRect = nav.getBoundingClientRect();
            const originX = navRect.left - PAD_X;
            const originY = navRect.top - PAD_Y;
            const cols = BACK_GRID_COLS;
            const rows = BACK_GRID_ROWS;
            const cw = W / cols;
            const ch = H / rows;
            const styleCache = new Map<Element, CSSStyleDeclaration>();
            const styleOf = (el: Element): CSSStyleDeclaration => {
                let s = styleCache.get(el);
                if (!s) {
                    s = getComputedStyle(el);
                    styleCache.set(el, s);
                }
                return s;
            };
            const opaque = (c: string) => Boolean(c) && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)';
            const parseAlpha = (c: string): number => {
                const m = /rgba?\([^,]+,[^,]+,\s*([^)]+)\)/i.exec(c);
                if (!m) return 1;
                const parts = m[1].split(/[,\s/]+/).filter(Boolean);
                return parts.length >= 4 ? Number.parseFloat(parts[3]) : Number.parseFloat(parts[parts.length - 1] || '1');
            };
            for (let r = 0; r < rows; r += 1) {
                for (let c = 0; c < cols; c += 1) {
                    const vx = originX + (c + 0.5) * cw;
                    const vy = originY + (r + 0.5) * ch;
                    if (vx < 0 || vx > window.innerWidth || vy < 0 || vy > window.innerHeight) continue;
                    const stack = document.elementsFromPoint(vx, vy).filter((el) => !nav.contains(el) && !el.closest('.bk-more'));
                    if (stack.length === 0) continue;
                    let bg = '';
                    for (const el of stack) {
                        const bc = styleOf(el).backgroundColor;
                        if (opaque(bc) && parseAlpha(bc) > 0.2) {
                            bg = bc;
                            break;
                        }
                    }
                    if (bg) {
                        ctx.fillStyle = bg;
                        ctx.fillRect(c * cw, r * ch, cw + 0.5, ch + 0.5);
                    }
                    const fg = styleOf(stack[0]).color;
                    if (opaque(fg)) {
                        ctx.save();
                        ctx.globalAlpha = 0.16;
                        ctx.fillStyle = fg;
                        ctx.fillRect(c * cw + cw * 0.18, r * ch + ch * 0.44, cw * 0.64, Math.max(1.5, ch * 0.12));
                        ctx.restore();
                    }
                }
            }
        }

        // 独立离屏 blurC 做模糊，绝不在 backC 上自绘自身
        bctx.drawImage(backC, 0, 0);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(PAD_X, PAD_Y, barW, barH, barH / 2);
        ctx.clip();
        ctx.save();
        try {
            ctx.filter = 'blur(5px)';
            ctx.drawImage(blurC, 0, 0, blurC.width, blurC.height, 0, 0, W, H);
        } catch {
            ctx.filter = 'none';
            ctx.drawImage(blurC, 0, 0, blurC.width, blurC.height, 0, 0, W, H);
        }
        ctx.restore();
        ctx.fillStyle = isDark ? 'rgba(28, 30, 38, 0.62)' : 'rgba(250, 250, 250, 0.64)';
        ctx.fillRect(PAD_X, PAD_Y, barW, barH);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(PAD_X, PAD_Y, barW, barH, barH / 2);
        ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.08)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
        ctx.restore();

        backDirty = false;
        hasPaintedBack = true;
        lastBackPaintAt = performance.now();
        lastBackPaintThemeSig = themeSig;
        lastBackPaintSizeKey = sizeKey;
        try {
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            gl.bindTexture(gl.TEXTURE_2D, texBack);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, backC);
        } catch {
            /* 兜底：保留透明背景，着色器仍会画 uFront 与光学细边 */
        }
    }

    function paintFront(): void {
        if (barW < 4 || barH < 4) return;
        const W = barW + PAD_X * 2;
        const H = barH + PAD_Y * 2;
        frontC.width = Math.max(1, Math.round(W * dpr));
        frontC.height = Math.max(1, Math.round(H * dpr));
        const f = frontC.getContext('2d');
        if (!f) return;
        f.setTransform(dpr, 0, 0, dpr, 0, 0);
        f.clearRect(0, 0, W, H);
        if (!snapshotsCache) snapshotsCache = collectIconSnapshots();
        const { icons, accent } = snapshotsCache;
        f.fillStyle = accent;
        f.textAlign = 'center';
        f.textBaseline = 'middle';
        for (const { snapshot, image } of icons) {
            if (image && image.complete && image.naturalWidth > 0) {
                try {
                    f.drawImage(image, snapshot.cx - snapshot.size / 2, snapshot.cy - snapshot.size / 2, snapshot.size, snapshot.size);
                } catch {
                    /* 忽略单枚图标绘制异常 */
                }
            }
            if (snapshot.label) {
                f.font = snapshot.font;
                f.fillText(snapshot.label, snapshot.lx, snapshot.ly);
            }
        }
    }

    function uploadFront(): void {
        if (contextLost || gl.isContextLost()) return;
        try {
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            gl.bindTexture(gl.TEXTURE_2D, texFront);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frontC);
        } catch {
            /* 忽略上传异常 */
        }
    }

    function renderFrame(): void {
        const activeProgram = prog;
        if (destroyed || contextLost || gl.isContextLost() || !activeProgram || barW <= 0 || barH <= 0) return;
        const W = barW + PAD_X * 2;
        const H = barH + PAD_Y * 2;
        const slotW = (barW - BAR_PAD * 2) / count;
        const u = lift;
        const isDark = isDarkTheme();
        const theme = isDark ? FROSTED.dark : FROSTED.light;
        const lensW = slotW + TAB_BAR.lift * u + Math.min(10, Math.abs(velX) * 6);
        const lensH = Math.max(20, barH - 8 + TAB_BAR.lift * u - Math.min(4, Math.abs(velX) * 2.5));
        const cx = PAD_X + BAR_PAD + (pos + 0.5) * slotW;
        const cy = PAD_Y + barH / 2;

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(activeProgram);
        if (vao) gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texBack);
        gl.uniform1i(uniforms.uBack ?? null, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texFront);
        gl.uniform1i(uniforms.uFront ?? null, 1);
        gl.uniform2f(uniforms.uSize ?? null, W, H);
        gl.uniform2f(uniforms.uCenter ?? null, cx, cy);
        gl.uniform2f(uniforms.uHalf ?? null, lensW / 2, lensH / 2);
        gl.uniform1f(uniforms.uCssPx ?? null, 1.0);
        gl.uniform1f(uniforms.uDevicePx ?? null, 1.0 / dpr);
        gl.uniform2f(uniforms.uLightDir ?? null, theme.lightDir[0], theme.lightDir[1]);
        gl.uniform4f(uniforms.uTab ?? null, Math.max(u, 0.001), u, 1.0 + TAB_BAR.magnify * u, isDark ? 1.0 : 0.0);
        gl.uniform4f(uniforms.uFaceLight ?? null, theme.faceLight[0], theme.faceLight[1], theme.faceLight[2], theme.faceLight[3]);
        gl.uniform1f(uniforms.uFaceAim ?? null, theme.faceAim);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const needsAnimation = (): boolean => {
        if (gesture) return true;
        return (
            Math.abs(lift - targetLift) > 0.002 ||
            Math.abs(liftVel) > 0.03 ||
            Math.abs(pos - targetPos) > 0.0015 ||
            Math.abs(posVel) > 0.01 ||
            Math.abs(velX) > 0.02
        );
    };

    function tick(now: number): void {
        rafId = 0;
        if (destroyed || suspended) return;
        const dt = Math.min(0.032, Math.max(0.001, (now - (lastFrameT || now)) / 1000));
        lastFrameT = now;

        if (gesture && backDirty && now - lastBackPaintAt > 140) paintBack();

        const spec = gesture ? followLiftSpring : liftSpring;
        [lift, liftVel] = stepSpring(lift, liftVel, targetLift, spec, dt);
        // 松手点按后若仍在飞向目标格，先保持抬起直到接近目标格最后 35% 再边滑边落回
        if (!gesture && targetLift > 0 && Math.abs(pos - targetPos) <= 0.35) {
            targetLift = 0;
        }
        if (awaitingClickUntil > 0 && (activeIndex() === targetPos || now >= awaitingClickUntil)) {
            awaitingClickUntil = 0;
        }
        // 落回阶段目标始终对齐当前激活格（导航取消/「更多」浮层时也绝不与静止胶囊错位）；
        // 长按松手后的 pointerup→click 宽限期内暂不拉回旧格，避免 1-2 帧回跳抖动
        if (!gesture && targetLift === 0 && !nav.classList.contains('is-idle') && now >= awaitingClickUntil) {
            targetPos = activeIndex();
        }
        [pos, posVel] = stepSpring(
            pos,
            posVel,
            targetPos,
            gesture && !gesture.moved ? settlePosSpring : gesture ? { stiffness: 900, damping: 60 } : settlePosSpring,
            dt
        );
        if (gesture?.moved) {
            pos = targetPos;
            posVel = 0;
        } // 横向拖动中直接跟手，不滞后
        velX *= Math.pow(0.02, dt);

        if (!gesture && targetLift === 0 && lift < 0.004) {
            lift = 0;
            liftVel = 0;
        }
        renderFrame();

        if (needsAnimation() || lift > 0) {
            rafId = requestAnimationFrame(tick);
        } else {
            finishToRest();
        }
    }

    const startLoop = (): void => {
        if (!rafId && !destroyed && !suspended) {
            lastFrameT = performance.now();
            rafId = requestAnimationFrame(tick);
        }
    };

    const finishToRest = (): void => {
        cancelAnimationFrame(rafId);
        rafId = 0;
        lift = 0;
        liftVel = 0;
        pos = targetPos;
        posVel = 0;
        velX = 0;
        awaitingClickUntil = 0;
        canvas.style.transform = '';
        nav.classList.remove('is-gl-active', 'is-lifted', 'is-dragging');
    };

    const setScrollListening = (on: boolean): void => {
        if (on === scrollListening) return;
        scrollListening = on;
        if (on) window.addEventListener('scroll', onScroll, { passive: true });
        else window.removeEventListener('scroll', onScroll);
    };

    function onScroll(): void {
        // 仅在手势存活期间触发：置脏标记，下一次 rAF 节流重采背景（140ms 上限）
        if (gesture) backDirty = true;
    }

    const releaseCapture = (id: number): void => {
        try {
            if (nav.hasPointerCapture?.(id)) nav.releasePointerCapture(id);
        } catch {
            /* 忽略无捕获场景 */
        }
    };

    const abortGesture = (settleToActive = true): void => {
        if (!gesture) return;
        const id = gesture.id;
        gesture = null;
        setScrollListening(false);
        nav.classList.remove('is-dragging');
        releaseCapture(id);
        if (settleToActive) {
            const idx = activeIndex();
            targetPos = idx;
            pos = idx;
        }
        targetLift = 0;
        velX = 0;
        finishToRest();
    };

    const onPointerDown = (event: PointerEvent): void => {
        if (suspended || destroyed || !event.isPrimary || event.button !== 0 || gesture) return;
        if (contextLost || gl.isContextLost()) {
            if (!contextLost) onContextLost(new Event('webglcontextlost', { cancelable: true }));
            return;
        }
        // 动态切换系统降级偏好（或 lite 开关）即时放行 CSS 胶囊与原生点击
        if (
            document.documentElement.dataset.bkLite === 'on' ||
            matchesMedia('(prefers-reduced-transparency: reduce)') ||
            matchesMedia('(prefers-reduced-motion: reduce)')
        ) {
            nav.classList.remove('is-gl-active', 'is-lifted', 'is-dragging');
            return;
        }
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (!nav.contains(event.target as Node | null)) return;
        refreshItems();
        if (barW < 4 || barH < 4 || count === 0) return;

        const hitTab = (event.target as Element | null)?.closest<HTMLElement>('.bk-tab');
        const hitIndex = hitTab ? items.indexOf(hitTab) : -1;
        const current = activeIndex();
        // 点按「更多」且当前激活格不是「更多」时不触发透镜横移（交由浮层与 :active，避免回旋镖）
        if (hitTab?.hasAttribute('data-bk-more-open') && (nav.classList.contains('is-idle') || current !== hitIndex)) {
            return;
        }

        awaitingClickUntil = 0;
        paintBack(); // 每次按压重新采样一次当下页面色彩（单次开销约 2ms），拖动中不逐帧重拍
        paintFront(); // 内部复用 snapshotsCache，避免首帧重复采集 DOM 图标
        uploadFront();

        const rect = nav.getBoundingClientRect();
        const pressPos = posFromClientX(event.clientX, rect.left, barW, count, BAR_PAD);
        const pressIndex = Math.max(0, Math.min(count - 1, Math.round(pressPos)));
        const alreadyGliding = nav.classList.contains('is-gl-active') && lift > 0.05;
        // 正在滑行中快速连点：保持当前半空 pos 顺势转向，不重置回旧激活格；
        // 静止起步时从当前激活格滑向按压格，仅在无激活格（is-idle）时从按压点出现
        if (!alreadyGliding) {
            pos = !nav.classList.contains('is-idle') && current >= 0 ? current : pressPos;
            posVel = 0;
        }
        targetPos = pressIndex;
        targetLift = 1;
        liftVel = 0;
        gesture = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastT: performance.now(),
            moved: false
        };
        // 接管前先同步画好首帧，配合 0ms class 切换避免上一击残影与起步双胶囊叠影
        renderFrame();
        nav.classList.add('is-gl-active', 'is-lifted');
        setScrollListening(true);
        startLoop();
    };

    const onPointerMove = (event: PointerEvent): void => {
        if (!gesture || event.pointerId !== gesture.id || suspended) return;
        const now = performance.now();
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;

        if (!gesture.moved) {
            // 竖向意图明显：交给浏览器原生滚动，取消透镜手势
            if (Math.abs(dy) > TAB_BAR.near && Math.abs(dy) > Math.abs(dx)) {
                abortGesture(true);
                return;
            }
            if (Math.abs(dx) > TAB_BAR.near && Math.abs(dx) > Math.abs(dy)) {
                gesture.moved = true;
                nav.classList.add('is-dragging');
                try {
                    nav.setPointerCapture(event.pointerId);
                } catch {
                    /* 部分环境不支持指针捕获 */
                }
            }
        }

        const rect = nav.getBoundingClientRect();
        if (barW <= 0 || rect.width !== barW) refreshItems();
        const dtMs = Math.max(8, now - gesture.lastT);
        velX = ((event.clientX - gesture.lastX) / dtMs) * 16;
        gesture.lastX = event.clientX;
        gesture.lastT = now;
        if (gesture.moved) {
            targetPos = posFromClientX(event.clientX, rect.left, barW, count, BAR_PAD);
            pos = targetPos;
        }
        // 两端弹性拉伸：透镜画布轻微横向跟出，不改动 nav 的 transform（避免与抽屉让位动画冲突）
        const maxIndex = count - 1;
        const over = pos < 0 ? pos : pos > maxIndex ? pos - maxIndex : 0;
        const pullPx = Math.max(-TAB_BAR.near, Math.min(TAB_BAR.near, over * (TAB_BAR.pull / 32) * 14));
        canvas.style.transform = pullPx ? `translate3d(${pullPx.toFixed(2)}px, 0, 0)` : '';
        startLoop();
    };

    const onPointerUp = (event: PointerEvent): void => {
        if (!gesture || event.pointerId !== gesture.id) return;
        const current = gesture;
        const moved = current.moved;
        releaseCapture(current.id);
        gesture = null;
        setScrollListening(false);
        nav.classList.remove('is-dragging');

        const rect = nav.getBoundingClientRect();
        const index = Math.max(0, Math.min(count - 1, Math.round(posFromClientX(event.clientX, rect.left, barW, count, BAR_PAD))));

        if (!moved) {
            // 普通点按：接近目标格最后 35% 时边滑边落回；非「更多」点按在 pointerup→click 间隙不回拉
            const isMoreTrigger = Boolean(items[index]?.hasAttribute('data-bk-more-open'));
            targetPos = isMoreTrigger ? activeIndex() : index;
            targetLift = Math.abs(pos - targetPos) > 0.35 ? 1 : 0;
            awaitingClickUntil = isMoreTrigger ? 0 : performance.now() + 120;
            velX = 0;
            startLoop();
            return;
        }

        const target = items[index];
        const prevActive = activeIndex();
        const isMoreButton = Boolean(target?.hasAttribute('data-bk-more-open'));
        velX = 0;
        targetLift = 0;

        if (!target || isMoreButton) {
            // 拖到「更多」：打开浮层，静止胶囊与透镜回到当前页所在格
            targetPos = prevActive;
            if (target) {
                target.click();
                armClickSuppression();
            }
            startLoop();
            return;
        }

        // 横向拖到新格：只更新透镜弹簧落点，--bk-index / 激活态统一交给 tabbar.ts 响应 click 写入
        targetPos = index;
        targetLift = 0;
        if (index !== prevActive) {
            target.click();
            armClickSuppression();
        }
        startLoop();
    };

    const armClickSuppression = (): void => {
        suppressClick = true;
        window.clearTimeout(suppressTimer);
        suppressTimer = window.setTimeout(() => {
            suppressClick = false;
        }, 400);
    };

    const onClickCapture = (event: MouseEvent): void => {
        if (suppressClick) {
            suppressClick = false;
            window.clearTimeout(suppressTimer);
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        awaitingClickUntil = 0;
    };

    const onPointerCancel = (event: PointerEvent): void => {
        if (gesture && event.pointerId === gesture.id) abortGesture(true);
    };

    const onWindowBlur = (): void => {
        abortGesture(true);
    };

    const onDragStart = (event: DragEvent): void => {
        event.preventDefault();
    };

    const syncCanvasSize = (): boolean => {
        const nextW = Math.max(1, Math.round((barW + PAD_X * 2) * dpr));
        const nextH = Math.max(1, Math.round((barH + PAD_Y * 2) * dpr));
        if (canvas.width === nextW && canvas.height === nextH) return false;
        canvas.width = nextW;
        canvas.height = nextH;
        snapshotsCache = null;
        return true;
    };

    const onResize = (): void => {
        if (destroyed) return;
        if (!nav.isConnected) {
            handle.destroy();
            return;
        }
        if (suspended) return;
        refreshItems();
        const resized = syncCanvasSize();
        if (gesture || lift > 0) {
            paintBack();
            paintFront();
            uploadFront();
            if (resized) renderFrame();
            startLoop();
        }
    };

    const onThemeChange = (): void => {
        const nextSig = readThemeSig();
        // Astro ClientRouter swap 会瞬时清空 <html> 上 SSR 缺失的 data-theme / data-theme-type，
        // 随后 Head.astro 的 changeTheme() 立即写回；忽略瞬态空签名避免切页期间误触发重采。
        if (nextSig === '|') return;
        if (nextSig === lastThemeSig) return;
        lastThemeSig = nextSig;
        snapshotsCache = null;
        backDirty = true;
        lastBackPaintAt = 0;
        if (gesture || lift > 0) {
            paintBack(true);
            paintFront();
            uploadFront();
            startLoop();
        }
    };

    const onVisibility = (): void => {
        if (document.hidden) abortGesture(true);
    };

    const onContextLost = (event: Event): void => {
        event.preventDefault(); // 允许浏览器后续派发 webglcontextrestored
        if (destroyed || contextLost) return;
        contextLost = true;
        abortGesture(true);
        cancelAnimationFrame(rafId);
        rafId = 0;
        lift = 0;
        liftVel = 0;
        targetLift = 0;
        velX = 0;
        canvas.style.transform = '';
        snapshotsCache = null;
        nav.classList.remove('is-gl-active', 'is-lifted', 'is-dragging');
        nav.classList.add('is-gl-lost');
    };

    const onContextRestored = (): void => {
        if (destroyed) return;
        deleteGlResources();
        if (!createGlResources()) {
            contextLost = true;
            nav.classList.add('is-gl-lost');
            return;
        }
        contextLost = false;
        nav.classList.remove('is-gl-lost');
        backDirty = true;
        hasPaintedBack = false;
        lastBackPaintAt = 0;
        snapshotsCache = null;
        refreshItems();
        canvas.width = Math.max(1, Math.round((barW + PAD_X * 2) * dpr));
        canvas.height = Math.max(1, Math.round((barH + PAD_Y * 2) * dpr));
    };

    const onAfterSwap = (): void => {
        if (destroyed) return;
        // transition:persist 未保留本 nav 时彻底释放监听、观察器与 WebGL 上下文
        if (!nav.isConnected) handle.destroy();
    };

    refreshItems();
    canvas.width = Math.max(1, Math.round((barW + PAD_X * 2) * dpr));
    canvas.height = Math.max(1, Math.round((barH + PAD_Y * 2) * dpr));

    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    nav.addEventListener('pointerdown', onPointerDown, { passive: true });
    nav.addEventListener('dragstart', onDragStart);
    nav.addEventListener('click', onClickCapture, true);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerCancel, { passive: true });
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('astro:after-swap', onAfterSwap);

    const themeObserver = typeof MutationObserver === 'function' ? new MutationObserver(onThemeChange) : null;
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-type'] });

    // 空闲预解码 SVG 图标并填充快照缓存（切主题/尺寸变更时会清空重采）
    queueMicrotask(() => {
        if (!destroyed && !contextLost && !snapshotsCache) {
            snapshotsCache = collectIconSnapshots();
        }
    });

    const handle: TabWebglHandle = {
        supported: true,
        suspend() {
            if (suspended || destroyed) return;
            suspended = true;
            // 手势中被打断时收手；正在跨格滑行的透镜保留 targetLift=1，仅在接近目标格或手势中断时清零
            if (gesture) {
                const id = gesture.id;
                gesture = null;
                releaseCapture(id);
                setScrollListening(false);
                nav.classList.remove('is-dragging');
                targetPos = activeIndex();
                targetLift = 0;
            } else if (Math.abs(pos - targetPos) <= 0.35) {
                targetLift = 0;
            }
            cancelAnimationFrame(rafId);
            rafId = 0;
            if (!needsAnimation() && lift <= 0) finishToRest();
        },
        resume() {
            if (destroyed) return;
            if (!nav.isConnected) {
                handle.destroy();
                return;
            }
            suspended = false;
            refreshItems();
            const resized = syncCanvasSize();
            if (needsAnimation() || lift > 0) {
                const themeSig = readThemeSig();
                const sizeKey = `${barW}x${barH}x${dpr}`;
                if (!hasPaintedBack || resized || themeSig !== lastBackPaintThemeSig || sizeKey !== lastBackPaintSizeKey) {
                    paintBack();
                }
                if (resized || !snapshotsCache) {
                    paintFront();
                    uploadFront();
                }
                renderFrame();
                startLoop();
            } else if (nav.classList.contains('is-gl-active')) {
                finishToRest();
            }
        },
        destroy() {
            if (destroyed) return;
            suspended = true;
            destroyed = true;
            gesture = null;
            setScrollListening(false);
            cancelAnimationFrame(rafId);
            rafId = 0;
            window.clearTimeout(suppressTimer);
            themeObserver?.disconnect();
            nav.removeEventListener('pointerdown', onPointerDown);
            nav.removeEventListener('dragstart', onDragStart);
            nav.removeEventListener('click', onClickCapture, true);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerCancel);
            window.removeEventListener('blur', onWindowBlur);
            window.removeEventListener('resize', onResize);
            document.removeEventListener('visibilitychange', onVisibility);
            document.removeEventListener('astro:after-swap', onAfterSwap);
            canvas.removeEventListener('webglcontextlost', onContextLost);
            canvas.removeEventListener('webglcontextrestored', onContextRestored);
            nav.classList.remove('is-gl-active', 'is-lifted', 'is-dragging', 'is-gl-lost');
            delete nav.dataset.bkGlTabs;
            if (!gl.isContextLost()) deleteGlResources();
            else {
                texBack = null;
                texFront = null;
                vao = null;
                prog = null;
            }
            gl.getExtension('WEBGL_lose_context')?.loseContext();
            canvas.remove();
            handlesByNav.delete(nav);
        }
    };

    handlesByNav.set(nav, handle);
    return handle;
}
