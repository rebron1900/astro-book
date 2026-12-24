export interface SleighBobSample {
    dy: number;
    bobY: number;
    bobDeg: number;
    rotDeg: number;
}

export interface SxChristmasMathApi {
    easeInOut(x: number): number;
    sleighBobScreen(elapsedSec: number, ltr: boolean): SleighBobSample;
    twinkleK(nowSec: number, dur: number, delay: number): number;
    blurredDiscAlpha(rho: number, outerRadius: number, sigma: number): number;
}

export declare function sxChristmasMath(): SxChristmasMathApi;
