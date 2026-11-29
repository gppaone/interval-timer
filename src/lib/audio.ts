// src/lib/audio.ts
let ctx: AudioContext | null = null;

function create(): AudioContext | null {
    if (typeof window === 'undefined') return null;

    const AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof window.AudioContext }).webkitAudioContext;
    if (!AudioContext) return null;
    return new AudioContext();
}

// One shared context: browsers limit how many can exist, and the timer beeps
// several times per exercise.
function getContext(): AudioContext | null {
    ctx ??= create();
    return ctx;
}

// iOS Safari uses states beyond the standard ones (such as "interrupted"), so
// compare as a string and treat anything but "running" as not playing.
const isRunning = (c: AudioContext) => (c.state as string) === 'running';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True if the context's clock is actually moving. */
async function isAdvancing(c: AudioContext): Promise<boolean> {
    const before = c.currentTime;
    await sleep(150);
    return c.currentTime > before;
}

/**
 * Make sure beeps will be heard. Call it from a tap (Start) and when the page
 * comes back to the foreground.
 *
 * After the phone sleeps, iOS can leave the context stopped, or reporting
 * "running" while its clock is frozen. Resuming fixes the first case; for the
 * second (or if resuming fails) the context is thrown away and rebuilt.
 */
export async function prepareAudio(): Promise<void> {
    const existed = ctx !== null;
    const c = getContext();
    if (!c) return;

    if (!isRunning(c)) await c.resume().catch(() => {});
    // A context we have only just created has nothing to recover from.
    if (!existed) return;
    if (isRunning(c) && (await isAdvancing(c))) return;

    // Still stuck: start over with a fresh context.
    const old = ctx;
    ctx = null;
    void old?.close().catch(() => {});
    const fresh = getContext();
    await fresh?.resume().catch(() => {});
}

/**
 * Re-arm the audio when the page returns from sleep, and on the next tap if
 * the browser would not restart it without one. Returns a cleanup function.
 */
export function installAudioRecovery(): () => void {
    if (typeof document === 'undefined') return () => {};

    const onVisible = () => {
        if (document.visibilityState === 'visible' && ctx) void prepareAudio();
    };
    // Browsers only restart audio from a user gesture, so the tap that wakes
    // the screen is the reliable moment to do it.
    const onTap = () => {
        if (ctx && !isRunning(ctx)) void prepareAudio();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pointerdown', onTap, true);
    return () => {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('pointerdown', onTap, true);
    };
}

export function playBeep(frequency = 880, duration = 0.15, type: OscillatorType = 'sine') {
    const ctx = getContext();
    if (!ctx) return;
    if (!isRunning(ctx)) void ctx.resume().catch(() => {});

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);

    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + duration);
}
