/**
 * 圣诞老人彩蛋：连点 10 下抽「圣诞夜签」（前 5 下只给星芒与轻铃音，第 6 下起提示）。
 */
import { getSeasonalLayer, getSeasonalWindow, isChristmas } from './shared';

interface Fortune {
    badge: string;
    title: string;
    text: string;
    yi: string;
    colorName: string;
    colorHex: string;
}

const EGG_TARGET = 10;
const EGG_HINT_AFTER = 5;

const FORTUNES: readonly Fortune[] = [
    { badge: '上上签', title: '灯泡常亮', text: '脑子里的那颗灯泡，今年会一直亮着。', yi: '随手记下刚冒出的好点子', colorName: '香槟金', colorHex: '#e9c37c' },
    { badge: '上上签', title: '万事顺遂', text: '愿你所行皆坦途，所遇皆温柔。', yi: '出门走走、晒晒太阳', colorName: '圣诞酒红', colorHex: '#c93543' },
    { badge: '吉签', title: '好梦满格', text: '今晚的雪很安静，梦也是甜的。', yi: '比平常早睡一个小时', colorName: '暖雪白', colorHex: '#f4f9fd' },
    { badge: '吉签', title: '松弛有度', text: '不必把每一天都排满，留白也是生活。', yi: '给自己十分钟发会儿呆', colorName: '松柏绿', colorHex: '#5d9b73' },
    { badge: '吉签', title: '灵感突至', text: '下一个好主意，正在拐角处等你。', yi: '洗一个舒舒服服的热水澡', colorName: '香槟金', colorHex: '#e9c37c' },
    { badge: '上上签', title: '平安喜乐', text: '平平常常的一天，本身就是很好的礼物。', yi: '给很久没联系的朋友发条消息', colorName: '圣诞酒红', colorHex: '#c93543' },
    { badge: '吉签', title: '心想事橙', text: '冬天很冷，但好事正在悄悄发生。', yi: '吃一颗甜橘子', colorName: '暖橙', colorHex: '#f29a4b' },
    { badge: '吉签', title: '荷包鼓鼓', text: '愿新年的每一笔进账，都比期待多一点。', yi: '存下一笔小小的心意金', colorName: '香槟金', colorHex: '#e9c37c' },
    { badge: '吉签', title: '步履轻盈', text: '想去的地方，慢慢走也一定会到。', yi: '去拍一张喜欢的照片', colorName: '松柏绿', colorHex: '#5d9b73' },
    { badge: '上上签', title: '热爱不减', text: '愿你一直保有，为小事着迷的能力。', yi: '折腾一个喜欢的小玩意儿', colorName: '圣诞酒红', colorHex: '#c93543' },
    { badge: '吉签', title: '暖意常伴', text: '有人惦记，有热汤喝，就是冬天最好的事。', yi: '喝一杯热可可或热茶', colorName: '暖雪白', colorHex: '#f4f9fd' },
    { badge: '上上签', title: '新岁如愿', text: '圣诞快乐。明年这时候，想要的都已经到手。', yi: '认真许一个小小的愿望', colorName: '香槟金', colorHex: '#e9c37c' }
];

export interface SantaEggController {
    activate(): void;
    deactivate(): void;
    triggerEgg(x?: number, y?: number): void;
    closeModal(): void;
    isHintPhase(): boolean;
}

export function createSantaEggController(opts: {
    reducedMotion: MediaQueryList;
    onMagicSnow: (ms: number) => void;
    onCelebrationFlight: () => void;
}): SantaEggController {
    const { reducedMotion, onMagicSnow, onCelebrationFlight } = opts;

    let eggClicks = 0;
    let deck: number[] = [];
    let currentFortune: Fortune | null = null;
    let audioCtx: AudioContext | null = null;
    let hintShown = false;
    let celebrationTimer = 0;
    let active = false;

    function bellSound(freqs: number[], gapMs = 0, volScale = 1): void {
        const win = getSeasonalWindow();
        const AudioCtor = typeof AudioContext !== 'undefined' ? AudioContext : win.webkitAudioContext;
        if (!AudioCtor) return;
        try {
            const ctx = audioCtx ?? (audioCtx = new AudioCtor());
            if (ctx.state === 'suspended') {
                void ctx.resume();
            }
            const now = ctx.currentTime;
            freqs.forEach((freq, i) => {
                const t0 = now + (i * gapMs) / 1000;
                [1, 2.76].forEach((mult, idx) => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.type = idx === 0 ? 'sine' : 'triangle';
                    osc.frequency.setValueAtTime(freq * mult, t0);
                    const peak = (idx === 0 ? 0.042 : 0.012) * volScale;
                    gain.gain.setValueAtTime(0.0001, t0);
                    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.006);
                    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + (idx === 0 ? 0.55 : 0.22));
                    osc.connect(gain).connect(ctx.destination);
                    osc.start(t0);
                    osc.stop(t0 + 0.6);
                });
            });
        } catch {
            // 浏览器策略禁止 Web Audio 时静默降级为无声动效
        }
    }

    function showToast(text: string, x: number, y: number, holdMs = 2400): void {
        const toast = document.getElementById('sx-egg-toast');
        if (!toast) return;
        toast.textContent = text;
        const vw = window.innerWidth;
        const left = Math.max(110, Math.min(vw - 110, x));
        const top = Math.max(48, y);
        toast.style.left = `${left}px`;
        toast.style.top = `${top}px`;
        toast.getAnimations().forEach((a) => a.cancel());
        toast.animate(
            [
                { opacity: 0, transform: 'translate(-50%, -95%) scale(0.94)' },
                { opacity: 1, transform: 'translate(-50%, -100%) scale(1)', offset: 0.12 },
                { opacity: 1, transform: 'translate(-50%, -110%)', offset: 0.78 },
                { opacity: 0, transform: 'translate(-50%, -135%) scale(0.97)' }
            ],
            { duration: holdMs, easing: 'ease-out', fill: 'forwards' }
        );
    }

    function starBurst(x: number, y: number, count: number): void {
        if (reducedMotion.matches) return;
        const host = getSeasonalLayer() || document.body;
        const colors = ['#ffd98e', '#fff3cf', '#e9c37c', '#f25c6a'];
        for (let idx = 0; idx < count; idx++) {
            const p = document.createElement('span');
            p.className = 'sx-particle';
            const size = 4 + Math.random() * 5;
            p.style.width = `${size}px`;
            p.style.height = `${size}px`;
            p.style.backgroundColor = colors[idx % colors.length];
            p.style.color = colors[idx % colors.length];
            p.style.boxShadow = '0 0 8px currentColor';
            host.appendChild(p);
            const ang = (Math.PI * 2 * idx) / count + Math.random() * 0.5;
            const dist = 26 + Math.random() * 46;
            const dx = Math.cos(ang) * dist;
            const dy = Math.sin(ang) * dist - 14;
            p.animate(
                [
                    { transform: `translate3d(${x}px,${y}px,0) scale(1)`, opacity: 1 },
                    { transform: `translate3d(${x + dx}px,${y + dy + 22}px,0) scale(0.15)`, opacity: 0 }
                ],
                { duration: 680 + Math.random() * 260, easing: 'cubic-bezier(0.16, 0.8, 0.3, 1)' }
            ).onfinish = () => p.remove();
        }
    }

    function confettiRain(originX?: number, originY?: number): void {
        if (reducedMotion.matches) return;
        const host = getSeasonalLayer() || document.body;
        const colors = ['#e9c37c', '#c93543', '#3fa46a', '#fff6df', '#f7d488', '#9ed7f0'];
        const ox = originX !== undefined ? originX : window.innerWidth / 2;
        const oy = originY !== undefined ? originY : window.innerHeight * 0.32;

        for (let i = 0; i < 64; i++) {
            const c = document.createElement('i');
            c.className = 'sx-confetti';
            c.style.backgroundColor = colors[i % colors.length];
            if (i % 5 === 0) {
                c.style.borderRadius = '50%';
                c.style.width = '8px';
                c.style.height = '8px';
            }
            host.appendChild(c);
            const vx = (Math.random() - 0.5) * 680;
            const vyUp = -(160 + Math.random() * 300);
            const fall = window.innerHeight * 0.72 + Math.random() * 180;
            const rot = (Math.random() - 0.5) * 900;
            c.animate(
                [
                    { transform: `translate3d(${ox}px,${oy}px,0) rotate(0deg)`, opacity: 1 },
                    {
                        transform: `translate3d(${ox + vx * 0.35}px,${oy + vyUp}px,0) rotate(${rot * 0.3}deg)`,
                        opacity: 1,
                        offset: 0.24
                    },
                    { transform: `translate3d(${ox + vx}px,${oy + fall}px,0) rotate(${rot}deg)`, opacity: 0 }
                ],
                { duration: 2400 + Math.random() * 1200, easing: 'cubic-bezier(0.25, 0.4, 0.5, 1)' }
            ).onfinish = () => c.remove();
        }
    }

    function drawFortune(): Fortune {
        if (!deck.length) {
            deck = FORTUNES.map((_, i) => i);
            for (let i = deck.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                const tmp = deck[i];
                deck[i] = deck[j];
                deck[j] = tmp;
            }
            const curIdx = currentFortune ? FORTUNES.indexOf(currentFortune) : -1;
            if (curIdx >= 0 && deck[deck.length - 1] === curIdx) {
                const t = deck[0];
                deck[0] = deck[deck.length - 1];
                deck[deck.length - 1] = t;
            }
        }
        const nextIndex = deck.pop() ?? 0;
        currentFortune = FORTUNES[nextIndex];
        return currentFortune;
    }

    function renderFortune(f: Fortune): void {
        const setTxt = (id: string, txt: string) => {
            const el = document.getElementById(id);
            if (el) el.textContent = txt;
        };
        setTxt('sx-egg-badge', f.badge);
        setTxt('sx-egg-title', f.title);
        setTxt('sx-egg-text', f.text);
        setTxt('sx-egg-yi', `今日宜：${f.yi}`);
        setTxt('sx-egg-color-name', f.colorName);
        const dot = document.getElementById('sx-egg-lucky-dot');
        if (dot) {
            dot.style.backgroundColor = f.colorHex;
            dot.style.background = f.colorHex;
        }
        const seal = document.getElementById('sx-egg-seal');
        if (seal) {
            seal.classList.remove('stamp-anim');
            void seal.offsetWidth;
            seal.classList.add('stamp-anim');
        }
    }

    function openModal(): void {
        const modal = document.getElementById('sx-egg-modal');
        if (!modal) return;
        modal.classList.add('is-open');
        modal.setAttribute('aria-hidden', 'false');
        const closeBtn = document.getElementById('sx-egg-close');
        if (closeBtn) closeBtn.focus({ preventScroll: true });
    }

    function closeModal(): void {
        const modal = document.getElementById('sx-egg-modal');
        if (!modal || !modal.classList.contains('is-open')) return;
        modal.classList.remove('is-open');
        modal.setAttribute('aria-hidden', 'true');
    }

    function triggerEgg(x?: number, y?: number): void {
        if (!isChristmas()) return;
        const ox = x !== undefined ? x : window.innerWidth / 2;
        const oy = y !== undefined ? y : window.innerHeight * 0.32;
        bellSound([1568, 2093, 2637, 3136], 85);
        confettiRain(ox, oy);
        onMagicSnow(16000);
        renderFortune(drawFortune());
        openModal();
        window.clearTimeout(celebrationTimer);
        celebrationTimer = window.setTimeout(() => {
            celebrationTimer = 0;
            if (isChristmas()) onCelebrationFlight();
        }, 450);
    }

    function onSantaClick(x: number, y: number): void {
        eggClicks++;
        starBurst(x, y, eggClicks > EGG_HINT_AFTER ? 10 : 6);
        if (eggClicks < EGG_TARGET) {
            bellSound([eggClicks % 2 === 0 ? 2093 : 2349], 0, eggClicks <= EGG_HINT_AFTER ? 0.35 : 1);
            if (eggClicks > EGG_HINT_AFTER) {
                const left = EGG_TARGET - eggClicks;
                showToast(
                    eggClicks === EGG_HINT_AFTER + 1
                        ? `🔔 叮！圣诞老人好像藏着惊喜，再点 ${left} 下`
                        : `🔔 铃儿响叮当 · 还差 ${left} 下`,
                    x,
                    y - 22,
                    2200
                );
            }
        } else {
            eggClicks = 0;
            triggerEgg(x, y);
        }
    }

    const handleClick = (e: MouseEvent): void => {
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#sx-egg-next')) {
            bellSound([2093, 2637], 65);
            renderFortune(drawFortune());
            return;
        }
        const copyBtn = target.closest<HTMLElement>('#sx-egg-copy');
        if (copyBtn) {
            const f = currentFortune;
            if (f && !copyBtn.dataset.busy) {
                const text = `【${f.badge} · ${f.title}】${f.text}（今日宜：${f.yi}）—— 来自「只是玩玩」的圣诞夜签`;
                const done = () => {
                    copyBtn.dataset.busy = '1';
                    copyBtn.textContent = '已复制 ✓';
                    window.setTimeout(() => {
                        copyBtn.textContent = '复制签文';
                        delete copyBtn.dataset.busy;
                    }, 1600);
                };
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(text).then(done, done);
                } else {
                    done();
                }
            }
            return;
        }
        if (target.closest('[data-egg-close]')) {
            closeModal();
            return;
        }
        const sleigh = target.closest('#sx-sleigh');
        if (sleigh && sleigh.classList.contains('is-flying') && isChristmas()) {
            e.preventDefault();
            onSantaClick(e.clientX, e.clientY);
        }
    };

    const handlePointerOver = (e: PointerEvent): void => {
        if (hintShown || !isChristmas() || eggClicks <= EGG_HINT_AFTER) return;
        const target = e.target;
        if (!(target instanceof Element) || !target.closest('#sx-sleigh')) return;
        const sleigh = document.getElementById('sx-sleigh');
        if (!sleigh || !sleigh.classList.contains('is-flying')) return;
        hintShown = true;
        const r = sleigh.getBoundingClientRect();
        showToast(`再点 ${EGG_TARGET - eggClicks} 下看看 🎁`, r.left + r.width / 2, r.top, 2600);
    };

    const handleKeyDown = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') closeModal();
    };

    function activate(): void {
        if (active) return;
        active = true;
        document.addEventListener('click', handleClick);
        document.addEventListener('pointerover', handlePointerOver);
        document.addEventListener('keydown', handleKeyDown);
    }

    function deactivate(): void {
        active = false;
        document.removeEventListener('click', handleClick);
        document.removeEventListener('pointerover', handlePointerOver);
        document.removeEventListener('keydown', handleKeyDown);
        window.clearTimeout(celebrationTimer);
        celebrationTimer = 0;
        closeModal();
        document.querySelectorAll('.sx-particle, .sx-confetti').forEach((node) => node.remove());
    }

    return {
        activate,
        deactivate,
        triggerEgg,
        closeModal,
        isHintPhase: () => eggClicks > EGG_HINT_AFTER
    };
}
