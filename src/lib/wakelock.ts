// Keeps the screen awake while a workout is running, using the Screen Wake Lock API.
//
// Browsers drop the lock whenever the page is hidden (screen locked, app
// switched), so it is requested again when the page comes back, and once more
// on the next tap if the browser refused (Safari sometimes does, right after
// returning from the lock screen, until the user touches the page).

export type WakeLockStatus =
	| 'off' // not wanted, or waiting to be (re)acquired
	| 'on' // the screen will stay on
	| 'unsupported' // this browser has no Wake Lock API
	| 'blocked'; // the browser refused the request

let current: WakeLockStatus = 'off';
const subscribers = new Set<(status: WakeLockStatus) => void>();

function setStatus(status: WakeLockStatus) {
	if (status === current) return;
	current = status;
	subscribers.forEach((run) => run(status));
}

/** A Svelte-compatible store: use it as `$wakeLockStatus` in a component. */
export const wakeLockStatus = {
	subscribe(run: (status: WakeLockStatus) => void) {
		run(current);
		subscribers.add(run);
		return () => {
			subscribers.delete(run);
		};
	}
};

let sentinel: WakeLockSentinel | null = null;
let wanted = false;
let requesting = false;
let listening = false;

async function acquire(): Promise<void> {
	if (!wanted || sentinel || requesting) return;

	if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
		setStatus('unsupported');
		return;
	}
	// The API only works while the page is visible; try again when it returns.
	if (document.visibilityState !== 'visible') return;

	requesting = true;
	try {
		const lock = await navigator.wakeLock.request('screen');
		if (!wanted) {
			// Told to stop while the request was in flight.
			await lock.release().catch(() => {});
			return;
		}
		sentinel = lock;
		setStatus('on');
		lock.addEventListener('release', () => {
			// The browser took it back (page hidden, low battery...). Our own
			// release() clears `sentinel` first, so this only fires for the system.
			if (sentinel === lock) {
				sentinel = null;
				setStatus('off');
			}
		});
	} catch {
		setStatus('blocked');
	} finally {
		requesting = false;
	}
}

function listen() {
	if (listening || typeof document === 'undefined') return;
	listening = true;

	// Back from the lock screen or another app: ask again.
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') void acquire();
	});
	// A tap is a user gesture, which is when a refused request is most likely to succeed.
	document.addEventListener(
		'pointerdown',
		() => {
			if (wanted && !sentinel) void acquire();
		},
		true
	);
}

/** Start keeping the screen on. Call it from a tap (the Start button). */
export function keepAwake(): void {
	wanted = true;
	listen();
	void acquire();
}

/** Let the screen sleep again (paused, finished, or leaving the page). */
export function allowSleep(): void {
	wanted = false;
	const lock = sentinel;
	sentinel = null;
	setStatus('off');
	void lock?.release().catch(() => {});
}
