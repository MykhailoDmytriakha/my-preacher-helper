"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';

import {
  UsePreachingTimerReturn
} from '@/types/TimerProps';
import {
  TimerMode,
  TimerPhase,
  TimerPhaseDurations,
  TimerSettings,
  TimerState,
  DEFAULT_TIMER_SETTINGS,
  TIMER_PHASE_COLORS
} from '@/types/TimerState';
import { beginClock, clockGoingOn, keepClock, letClockGo, OVERTIME_SECONDS, preachingClock, secondsPreached, totalOf, type PreachingClock } from '@/utils/preachingClock';
import {
  triggerScreenBlink
} from '@/utils/visualEffects';

const TIMER_MODE_KEY = 'preaching-timer-mode';
const TIMER_DURATION_KEY = 'preaching-timer-duration';
const TIMER_PHASE_DURATIONS_KEY = 'preaching-timer-phase-durations';

const phaseAt = (elapsed: number, durations: TimerPhaseDurations): TimerPhase => {
  if (elapsed < durations.introduction) return 'introduction';
  return elapsed < durations.introduction + durations.main ? 'main' : 'conclusion';
};

/** The number, the part and the status of a count, all from the same moment. */
function stateOf(clock: Omit<PreachingClock, 'sermonId' | 'run'>, now: number): TimerState {
  const elapsed = secondsPreached(clock, now);
  const total = totalOf(clock.durations);
  const over = elapsed >= total;
  const phase = phaseAt(elapsed, clock.durations);
  // Past the overtime the count has stopped by itself, whoever looks first: a tick, a press or an opened screen.
  const ended = elapsed >= total + OVERTIME_SECONDS;
  const paused = clock.pausedTime !== null && !ended;
  return {
    totalDuration: total,
    timeRemaining: ended ? -OVERTIME_SECONDS : total - elapsed,
    startTime: clock.startTime,
    pausedTime: paused ? clock.pausedTime : null,
    currentPhase: over ? 'finished' : phase,
    phaseStartTime: phase === 'introduction' ? 0 : phase === 'main' ? clock.durations.introduction : clock.durations.introduction + clock.durations.main,
    introductionDuration: clock.durations.introduction,
    mainDuration: clock.durations.main,
    conclusionDuration: clock.durations.conclusion,
    status: paused ? 'paused' : over ? 'finished' : 'running',
    isRunning: !paused && !ended,
    isPaused: paused,
    isFinished: over && !paused,
    lastPhaseChange: null,
    blinkCount: 0,
  };
}

/** Not begun: the whole time stands. */
const idleState = (durations: TimerPhaseDurations): TimerState => ({
  totalDuration: totalOf(durations),
  timeRemaining: totalOf(durations),
  startTime: null,
  pausedTime: null,
  currentPhase: 'introduction',
  phaseStartTime: 0,
  introductionDuration: durations.introduction,
  mainDuration: durations.main,
  conclusionDuration: durations.conclusion,
  status: 'idle',
  isRunning: false,
  isPaused: false,
  isFinished: false,
  lastPhaseChange: null,
  blinkCount: 0,
});

const durationsOf = (state: TimerState): TimerPhaseDurations =>
  ({ introduction: state.introductionDuration, main: state.mainDuration, conclusion: state.conclusionDuration });

export const usePreachingTimer = (
  initialSettings?: Partial<TimerSettings>,
  events?: {
    onFinish?: () => void;
    onPhaseChange?: (phase: TimerPhase) => void;
    onEmergency?: (timeRemaining: number) => void;
  },
  /** The sermon the count belongs to: kept on this device, it goes on after the screen is drawn anew. */
  sermonId?: string
): UsePreachingTimerReturn => {
  // Merge default settings with provided settings
  const settings: TimerSettings = useMemo(() => ({
    ...DEFAULT_TIMER_SETTINGS,
    ...initialSettings
  }), [initialSettings]);

  const isValidDuration = (value: number): boolean => Number.isFinite(value) && Number.isInteger(value) && value >= 0;

  const computeDurationsFromTotal = useCallback((total: number): TimerPhaseDurations => {
    const intro = Math.floor(total * settings.introductionRatio);
    const main = Math.floor(total * settings.mainRatio);
    const conclusion = Math.max(0, total - intro - main);
    return { introduction: intro, main, conclusion };
  }, [settings.introductionRatio, settings.mainRatio]);

  // Load saved timer duration from localStorage
  const loadSavedDuration = (): number => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(TIMER_DURATION_KEY);
        const parsed = saved ? parseInt(saved, 10) : NaN;
        if (Number.isFinite(parsed) && parsed >= 0) {
          return parsed;
        }
        return settings.totalDuration;
      } catch (error) {
        console.warn('Failed to load saved timer duration:', error);
        return settings.totalDuration;
      }
    }
    return settings.totalDuration;
  };

  const loadSavedMode = (): TimerMode => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return 'total';
    }
    try {
      const saved = localStorage.getItem(TIMER_MODE_KEY);
      return saved === 'sections' ? 'sections' : 'total';
    } catch (error) {
      console.warn('Failed to load timer mode:', error);
      return 'total';
    }
  };

  const loadSavedPhaseDurations = (): TimerPhaseDurations | null => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      return null;
    }
    try {
      const saved = localStorage.getItem(TIMER_PHASE_DURATIONS_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved) as TimerPhaseDurations;
      if (
        parsed &&
        isValidDuration(parsed.introduction) &&
        isValidDuration(parsed.main) &&
        isValidDuration(parsed.conclusion)
      ) {
        return parsed;
      }
    } catch (error) {
      console.warn('Failed to load phase durations:', error);
    }
    return null;
  };

  const saveDuration = (duration: number): void => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(TIMER_DURATION_KEY, duration.toString());
      } catch (error) {
        console.warn('Failed to save timer duration:', error);
      }
    }
  };

  const saveMode = (mode: TimerMode): void => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(TIMER_MODE_KEY, mode);
      } catch (error) {
        console.warn('Failed to save timer mode:', error);
      }
    }
  };

  const savePhaseDurations = (durations: TimerPhaseDurations): void => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(TIMER_PHASE_DURATIONS_KEY, JSON.stringify(durations));
      } catch (error) {
        console.warn('Failed to save phase durations:', error);
      }
    }
  };

  const savedMode = loadSavedMode();
  const savedPhaseDurations = loadSavedPhaseDurations();
  const savedTotalDuration = loadSavedDuration();

  const initialMode: TimerMode = savedMode === 'sections' && savedPhaseDurations ? 'sections' : 'total';
  const initialDurations = initialMode === 'sections' && savedPhaseDurations
    ? savedPhaseDurations
    : computeDurationsFromTotal(savedTotalDuration);

  const [timerMode, setTimerMode] = useState<TimerMode>(initialMode);

  /** The time chosen on this screen: a count taken up from the device brings its own, and once it is stopped this one stands again. */
  const chosen = useRef<TimerPhaseDurations | null>(null);
  /** The time kept on the device, as it reads now: it too may come back after the screen is drawn. */
  const preferred = useRef(initialDurations);
  preferred.current = initialDurations;
  const timeToStand = () => chosen.current ?? preferred.current;

  // Timer state
  const [timerState, setTimerState] = useState<TimerState>(() => {
    const now = Date.now();
    const goingOn = sermonId ? clockGoingOn(sermonId, now) : null;
    return goingOn ? stateOf(goingOn, now) : idleState(initialDurations);
  });
  const timerStateRef = useRef(timerState);

  /*
   * ONLY A PRESS WRITES THE COUNT TO THE DEVICE; drawing the screen never does. The device's memory may answer after the screen is drawn
   * (`localMirror.client.ts`), with a later pause or stop than the record shown first: until the person presses something here the screen
   * follows the record, and writing the first one back would have undone the later.
   */
  const kept = preachingClock.useChoice().clock;
  const touched = useRef(false);
  /** The count on this screen; null — none. */
  const run = useRef<number | null>(null);
  const shownKept = useRef(kept);
  useEffect(() => {
    if (!sermonId || touched.current) return;
    const goingOn = clockGoingOn(sermonId, Date.now());
    run.current = goingOn?.run ?? null;
    if (shownKept.current === kept) return;
    shownKept.current = kept;
    // The count and its state change together: a press in this very moment acts on the count now shown.
    timerStateRef.current = goingOn ? stateOf(goingOn, Date.now()) : idleState(timeToStand());
    setTimerState(timerStateRef.current);
  }, [sermonId, kept]);

  const press = useCallback((change: (state: TimerState, now: number) => TimerState) => {
    const now = Date.now();
    const state = change(timerStateRef.current, now);
    if (state === timerStateRef.current) return;
    timerStateRef.current = state;
    setTimerState(state);
    if (!sermonId) return;
    touched.current = true;
    if (state.startTime !== null && (state.isRunning || state.isPaused)) {
      const begins = run.current === null;
      run.current ??= state.startTime;
      (begins ? beginClock : keepClock)({ sermonId, run: run.current, startTime: state.startTime, pausedTime: state.pausedTime, durations: durationsOf(state) });
    } else if (run.current !== null) {
      letClockGo(run.current);
      run.current = null;
    }
  }, [sermonId]);

  // Refs for interval management
  const intervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventsRef = useRef<typeof events>(events);

  useEffect(() => {
    timerStateRef.current = timerState;
  }, [timerState]);

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  // Calculate current phase and progress
  const calculateCurrentPhase = useCallback((elapsedSeconds: number): TimerPhase => {
    const introDuration = timerState.introductionDuration;
    const mainDuration = timerState.mainDuration;
    const introEnd = introDuration;
    const mainEnd = introDuration + mainDuration;

    if (elapsedSeconds < introEnd) {
      return 'introduction';
    } else if (elapsedSeconds < mainEnd) {
      return 'main';
    } else {
      return 'conclusion';
    }
  }, [timerState.introductionDuration, timerState.mainDuration]);

  // Calculate phase progress (0-1)
  const calculatePhaseProgress = useCallback((elapsedSeconds: number, phase: TimerPhase): number => {
    // Calculate the correct phase start time for each phase independently
    const introDuration = timerState.introductionDuration;
    const mainDuration = timerState.mainDuration;
    const conclusionDuration = timerState.conclusionDuration;

    let phaseStartTime: number;
    let phaseDuration: number;

    switch (phase) {
      case 'introduction':
        phaseStartTime = 0;
        phaseDuration = introDuration;
        break;
      case 'main':
        phaseStartTime = introDuration;
        phaseDuration = mainDuration;
        break;
      case 'conclusion':
        phaseStartTime = introDuration + mainDuration;
        phaseDuration = conclusionDuration;
        break;
      default:
        return 0;
    }

    if (phaseDuration === 0) {
      return elapsedSeconds >= phaseStartTime ? 1 : 0;
    }

    const phaseElapsed = elapsedSeconds - phaseStartTime;
    return Math.max(0, Math.min(phaseElapsed / phaseDuration, 1));
  }, [timerState.introductionDuration, timerState.mainDuration, timerState.conclusionDuration]);

  // Trigger screen blink effect for timer completion
  const triggerCompletionBlink = useCallback(async () => {
    try {
      await triggerScreenBlink({
        duration: 500,
        intensity: 0.8,
        repeat: 3,
        color: TIMER_PHASE_COLORS.finished
      });
    } catch (error) {
      console.warn('Failed to trigger completion blink effect:', error);
    }
  }, []);


  // Update timer every second
  useEffect(() => {
    if (timerState.isRunning && !timerState.isPaused && timerState.startTime) {
      intervalRef.current = setInterval(() => {
        setTimerState((prevState: TimerState) => {
          // A tick already on its way when the count was paused, stopped or replaced changes nothing.
          if (!prevState.startTime || !prevState.isRunning) return prevState;

          const now = Date.now();
          const elapsedMs = now - prevState.startTime;
          const elapsedSeconds = Math.floor(elapsedMs / 1000);

          // Calculate total time remaining (can go negative)
          const timeRemaining = prevState.totalDuration - elapsedSeconds;

          // Stop timer if it has been in negative territory for more than 5 minutes
          if (timeRemaining <= -OVERTIME_SECONDS) {
            return {
              ...prevState,
              timeRemaining: -OVERTIME_SECONDS, // Cap at -5 minutes
              isRunning: false, // Stop the timer
              isPaused: false,
              isFinished: true,
              currentPhase: 'finished',
              status: 'finished'
            };
          }

          // Check if timer just finished (only set finished status once when reaching 0)
          if (timeRemaining <= 0 && prevState.status !== 'finished' && prevState.timeRemaining > 0) {
            // Don't clear interval - let timer continue showing negative values
            // Trigger full screen blink
            triggerCompletionBlink();

            // Call the finish event callback
            eventsRef.current?.onFinish?.();

            return {
              ...prevState,
              timeRemaining: timeRemaining, // Allow negative values
              status: 'finished',
              isRunning: true, // Keep running to show negative countdown
              isFinished: true,
              currentPhase: 'finished',
              lastPhaseChange: now
            };
          }

          // Check for phase changes
          const currentPhase = calculateCurrentPhase(elapsedSeconds);
          const phaseChanged = currentPhase !== prevState.currentPhase;

          if (phaseChanged && prevState.status !== 'finished') {
            // Calculate the correct phaseStartTime for the new phase
            const introDuration = prevState.introductionDuration;
            const mainDuration = prevState.mainDuration;
            let newPhaseStartTime: number;

            switch (currentPhase) {
              case 'introduction':
                newPhaseStartTime = 0;
                break;
              case 'main':
                newPhaseStartTime = introDuration;
                break;
              case 'conclusion':
                newPhaseStartTime = introDuration + mainDuration;
                break;
              default:
                newPhaseStartTime = 0;
            }

            return {
              ...prevState,
              timeRemaining,
              currentPhase,
              phaseStartTime: newPhaseStartTime,
              lastPhaseChange: now,
              blinkCount: 0
            };
          }

          return {
            ...prevState,
            timeRemaining,
            currentPhase: phaseChanged ? currentPhase : prevState.currentPhase
          };
        });
      }, 1000);
    } else {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [timerState.isRunning, timerState.isPaused, timerState.startTime, timerState.totalDuration, calculateCurrentPhase, triggerCompletionBlink]);

  // Timer actions
  const start = useCallback(() => press((state, now) => (state.startTime !== null ? state
    : { ...stateOf({ startTime: now, pausedTime: null, durations: durationsOf(state) }, now), lastPhaseChange: now })), [press]);

  const pause = useCallback(() => press((state, now) => (state.startTime === null ? state
    : stateOf({ startTime: state.startTime, pausedTime: now, durations: durationsOf(state) }, now))), [press]);

  const resume = useCallback(() => press((state, now) => (!state.pausedTime || !state.startTime ? state
    : stateOf({ startTime: state.startTime + now - state.pausedTime, pausedTime: null, durations: durationsOf(state) }, now))), [press]);

  /** Lets the count go: the time chosen stands whole. */
  const stop = useCallback(() => press(() => idleState(timeToStand())), [press]);
  const reset = stop;

  /** To the next part that has a length, giving it its whole time; from the last one — to the end. */
  const skip = useCallback(() => press((state, now) => {
    if (!state.startTime) return state;
    // On pause the count stands at the moment of the pause, and the new place is measured from it.
    const stands = state.pausedTime ?? now;
    const elapsed = Math.floor((stands - state.startTime) / 1000);
    const durations = durationsOf(state);
    const next = [
      { at: durations.introduction, lasts: durations.main },
      { at: durations.introduction + durations.main, lasts: durations.conclusion },
    ].find(({ at, lasts }) => at > elapsed && lasts > 0);
    if (!next) {
      return { ...state, timeRemaining: 0, status: 'finished', isRunning: false, isPaused: false, isFinished: true, currentPhase: 'finished', lastPhaseChange: now };
    }
    return { ...stateOf({ startTime: stands - next.at * 1000, pausedTime: state.pausedTime, durations }, now), lastPhaseChange: now };
  }), [press]);

  /** Choosing a time begins nothing: a count the device answers with later is still taken up. */
  const choose = (durations: TimerPhaseDurations) => {
    chosen.current = durations;
    timerStateRef.current = idleState(durations);
    setTimerState(timerStateRef.current);
  };

  const setDuration = useCallback((seconds: number) => {
    if (timerStateRef.current.status !== 'idle') {
      return;
    }

    const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
    const durations = computeDurationsFromTotal(safeSeconds);

    choose(durations);

    setTimerMode('total');
    saveMode('total');
    saveDuration(safeSeconds);
  }, [computeDurationsFromTotal]);

  const setPhaseDurations = useCallback((durations: TimerPhaseDurations) => {
    if (timerStateRef.current.status !== 'idle') {
      return;
    }

    if (
      !isValidDuration(durations.introduction) ||
      !isValidDuration(durations.main) ||
      !isValidDuration(durations.conclusion)
    ) {
      return;
    }

    const safeDurations: TimerPhaseDurations = {
      introduction: durations.introduction,
      main: durations.main,
      conclusion: durations.conclusion
    };
    const total = safeDurations.introduction + safeDurations.main + safeDurations.conclusion;

    choose(safeDurations);

    setTimerMode('sections');
    saveMode('sections');
    savePhaseDurations(safeDurations);
    saveDuration(total);
  }, []);

  // Calculate progress information
  const { startTime, pausedTime } = timerState;
  const elapsedSeconds = startTime !== null ? secondsPreached({ startTime, pausedTime }, Date.now()) : 0;

  const totalProgress = timerState.totalDuration > 0
    ? Math.min(elapsedSeconds / timerState.totalDuration, 1)
    : 0;

  const phaseProgressByPhase = useMemo(() => {
    const introDuration = timerState.introductionDuration;
    const mainDuration = timerState.mainDuration;
    const conclusionDuration = timerState.conclusionDuration;
    const introStart = 0;
    const mainStart = introDuration;
    const conclusionStart = introDuration + mainDuration;

    const computeProgress = (start: number, duration: number): number => {
      if (duration === 0) {
        return elapsedSeconds >= start ? 1 : 0;
      }
      if (elapsedSeconds <= start) return 0;
      const end = start + duration;
      if (elapsedSeconds >= end) return 1;
      return (elapsedSeconds - start) / duration;
    };

    return {
      introduction: computeProgress(introStart, introDuration),
      main: computeProgress(mainStart, mainDuration),
      conclusion: computeProgress(conclusionStart, conclusionDuration)
    };
  }, [elapsedSeconds, timerState.introductionDuration, timerState.mainDuration, timerState.conclusionDuration]);

  const phaseProgress = calculatePhaseProgress(elapsedSeconds, timerState.currentPhase);

  // Format time for display
  const formatTime = (seconds: number): string => {
    const mins = Math.floor(Math.abs(seconds) / 60);
    const secs = Math.abs(seconds) % 60;
    const sign = seconds < 0 ? '-' : '';
    return `${sign}${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Get current display color
  const getDisplayColor = (): string => {
    // Show red color for negative time (finished state with negative values)
    if (timerState.timeRemaining < 0 && timerState.status === 'finished') {
      return '#EF4444'; // Red color for negative time
    }
    // The light theme has its own of the colours a white bar drowns (`preaching-timer.css`).
    return `var(--timer-${timerState.currentPhase}, ${TIMER_PHASE_COLORS[timerState.currentPhase]})`;
  };

  // Return hook interface
  return {
    // State
    timerState: {
      timeRemaining: timerState.timeRemaining,
      currentPhase: timerState.currentPhase,
      status: timerState.status,
      isRunning: timerState.isRunning,
      isPaused: timerState.isPaused,
      isFinished: timerState.isFinished
    },

    // Progress
    progress: {
      totalProgress,
      phaseProgress,
      phaseProgressByPhase,
      timeElapsed: elapsedSeconds,
      timeRemaining: timerState.timeRemaining
    },

    // Visual state
    visualState: {
      displayTime: formatTime(timerState.timeRemaining),
      displayColor: getDisplayColor(),
      phaseLabel: timerState.currentPhase,
      isEmergency: timerState.timeRemaining < 60 && timerState.isRunning, // Last minute warning
      animationClass: ''
    },

    // Actions
    actions: {
      start,
      pause,
      resume,
      stop,
      skip,
      reset,
      setDuration,
      setPhaseDurations
    },

  // Settings
  settings: {
    totalDuration: timerState.totalDuration,
    introductionRatio: settings.introductionRatio,
    mainRatio: settings.mainRatio,
    conclusionRatio: settings.conclusionRatio,
    mode: timerMode,
    phaseDurations: {
      introduction: timerState.introductionDuration,
      main: timerState.mainDuration,
      conclusion: timerState.conclusionDuration,
    },
    updateSettings: () => {
      // This would update settings and recalculate durations
      // TODO: Implement settings persistence
    }
  },

    // Events
    events: events || {}
  };
};
