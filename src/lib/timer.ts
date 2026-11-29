// Pure timer logic (no Svelte, no audio, no clock) so it can be tested on its own.

export type Interval = { id: string; name: string; duration: number; type: 'work' | 'rest' };

/** Seconds of "get ready" countdown before every exercise (work interval). */
export const GET_READY_SECONDS = 3;

export const MAX_ROUNDS = 99;
export const MAX_ROUND_REST = 3600;
export const DEFAULT_ROUND_REST = 60;

/** What the timer runs: the interval list, repeated `rounds` times. */
export type Plan = {
	intervals: Interval[];
	rounds: number;
	/** Seconds of rest between rounds (not after the last one). */
	roundRest: number;
};

export type TimerState = {
	/** Zero-based round. During a round rest this is the round about to start. */
	round: number;
	index: number;
	/** Seconds left in the current interval (or in the round rest). */
	timeLeft: number;
	/** Seconds left in the get-ready countdown; 0 when not counting down. */
	getReady: number;
	/** True while resting between rounds. */
	inRoundRest: boolean;
};

export type Beep = 'countdown' | 'go' | 'warning' | 'transition' | null;

export type Step = { state: TimerState; beep: Beep; finished: boolean };

export type UpNext =
	| { kind: 'interval'; interval: Interval; round: number }
	| { kind: 'roundRest'; duration: number; round: number }
	| null;

/** The state at the very beginning of a workout, before Start is pressed. */
export function initialState(plan: Plan): TimerState {
	return {
		round: 0,
		index: 0,
		timeLeft: plan.intervals[0]?.duration ?? 0,
		getReady: 0,
		inRoundRest: false
	};
}

/** True only for the first exercise of the workout (round 0, first 'work' interval). */
function isFirstExercise(plan: Plan, index: number, round: number): boolean {
	return round === 0 && plan.intervals.findIndex((i) => i.type === 'work') === index;
}

/**
 * Enter interval `index` of `round`. Only the first exercise of the workout
 * starts with a get-ready countdown (and its first beep); everything else
 * starts straight away.
 */
export function beginInterval(plan: Plan, index: number, round = 0): Step {
	const interval = plan.intervals[index];
	if (!interval) return { state: initialState(plan), beep: null, finished: true };

	const countdown = isFirstExercise(plan, index, round) ? GET_READY_SECONDS : 0;
	return {
		state: { round, index, timeLeft: interval.duration, getReady: countdown, inRoundRest: false },
		beep: countdown > 0 ? 'countdown' : 'transition',
		finished: false
	};
}

/** What comes after the current interval (or round rest). */
export function upNext(plan: Plan, state: TimerState): UpNext {
	const first = plan.intervals[0];

	if (state.inRoundRest) {
		return first ? { kind: 'interval', interval: first, round: state.round } : null;
	}

	const next = plan.intervals[state.index + 1];
	if (next) return { kind: 'interval', interval: next, round: state.round };

	if (state.round < plan.rounds - 1) {
		if (plan.roundRest > 0) {
			return { kind: 'roundRest', duration: plan.roundRest, round: state.round + 1 };
		}
		return first ? { kind: 'interval', interval: first, round: state.round + 1 } : null;
	}
	return null;
}

/** Advance the timer by one second. */
export function tick(plan: Plan, state: TimerState): Step {
	// Get-ready countdown: 3 -> 2 -> 1 -> go. Each second beeps.
	if (state.getReady > 0) {
		if (state.getReady > 1) {
			return {
				state: { ...state, getReady: state.getReady - 1 },
				beep: 'countdown',
				finished: false
			};
		}
		return { state: { ...state, getReady: 0 }, beep: 'go', finished: false };
	}

	const next = upNext(plan, state);

	if (state.timeLeft <= 1) {
		if (state.inRoundRest) return beginInterval(plan, 0, state.round);

		if (next?.kind === 'roundRest') {
			return {
				state: {
					round: next.round,
					index: state.index,
					timeLeft: next.duration,
					getReady: 0,
					inRoundRest: true
				},
				beep: 'transition',
				finished: false
			};
		}
		if (next) return beginInterval(plan, next.round === state.round ? state.index + 1 : 0, next.round);

		return { state: initialState(plan), beep: 'transition', finished: true };
	}

	const timeLeft = state.timeLeft - 1;
	// The last 3 seconds of every interval (rests included) beep, except when the
	// get-ready countdown follows, which only precedes the very first exercise.
	const firstWork = plan.intervals.find((i) => i.type === 'work');
	const nextHasCountdown =
		next?.kind === 'interval' && next.round === 0 && next.interval === firstWork;
	const warn = timeLeft <= 3 && !nextHasCountdown;
	return { state: { ...state, timeLeft }, beep: warn ? 'warning' : null, finished: false };
}

export type Advance = Step & { steps: number };

/**
 * Advance the timer by up to `seconds` seconds in one go, for catching up after
 * the page was asleep. The returned beep is the last step's only; stops early
 * if the workout finishes.
 */
export function advance(plan: Plan, state: TimerState, seconds: number): Advance {
	let current = state;
	let beep: Beep = null;
	let finished = false;
	let steps = 0;

	while (steps < seconds && !finished) {
		const step = tick(plan, current);
		current = step.state;
		beep = step.beep;
		finished = step.finished;
		steps += 1;
	}
	return { state: current, beep, finished, steps };
}

/** Whole, non-negative seconds; anything else (blank, NaN, negative) counts as 0. */
function seconds(value: unknown): number {
	const n = Math.floor(Number(value));
	return Number.isFinite(n) && n > 0 ? n : 0;
}

export type TimeSummary = {
	exercises: number;
	rests: number;
	getReady: number;
	/** Exercises + rests for one round (excludes the get-ready countdown). */
	round: number;
	/** Rest time between rounds, in total. */
	roundRests: number;
	/** Everything: the get-ready countdown, all rounds and the rests between them. */
	workout: number;
};

/** How long a round (and the whole workout) takes. */
export function summarize(plan: Plan): TimeSummary {
	let exercises = 0;
	let rests = 0;
	let exerciseCount = 0;
	for (const interval of plan.intervals) {
		if (interval.type === 'work') {
			exercises += seconds(interval.duration);
			exerciseCount += 1;
		} else {
			rests += seconds(interval.duration);
		}
	}

	const rounds = Math.max(1, Math.floor(plan.rounds) || 1);
	const getReady = exerciseCount > 0 ? GET_READY_SECONDS : 0; // once per workout
	const round = exercises + rests;
	const roundRests = (rounds - 1) * seconds(plan.roundRest);

	return {
		exercises,
		rests,
		getReady,
		round,
		roundRests,
		workout: round * rounds + roundRests + getReady
	};
}

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function formatTime(totalSeconds: number): string {
	const s = Math.max(0, Math.round(totalSeconds));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(s % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
