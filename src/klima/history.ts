/* The charts of the room history: the history itself (fetchHistory, stateAt, HistoryPoint, HistoryMap, HOUR_MS) is the core's (core/history). */
import { HOUR_MS, stateAt } from "../core/history";
import type { HistoryPoint } from "../core/history";
import type { TrendAxis } from "./types";

/** One interval of a state layer in the room history. */
export interface Segment {
  start: number;
  end: number;
  value: string;
}

function toNumber(state: string | undefined): number | undefined {
  if (state === undefined) {
    return undefined;
  }
  const value = Number.parseFloat(state);
  return Number.isFinite(value) ? value : undefined;
}

/** Last known numeric value at the end of each of `count` equal buckets. */
export function sampleNumeric(
  points: HistoryPoint[] | undefined,
  startMs: number,
  endMs: number,
  count: number,
): Array<number | undefined> {
  const step = (endMs - startMs) / count;
  const numeric = (points ?? []).filter((point) => toNumber(point.state) !== undefined);
  return Array.from({ length: count }, (_, index) =>
    toNumber(stateAt(numeric, startMs + (index + 1) * step)),
  );
}

/**
 * Numeric points of a history in the window. `ignoreZero` drops an exact 0: a sensor that has just
 * been switched on reports 0 before its first measurement (temperature, humidity), which is no value.
 */
export function numericSeries(
  points: HistoryPoint[] | undefined,
  startMs: number,
  endMs: number,
  ignoreZero = false,
): Array<{ t: number; v: number }> {
  const series: Array<{ t: number; v: number }> = [];
  for (const point of points ?? []) {
    const value = toNumber(point.state);
    if (value !== undefined && !(ignoreZero && value === 0) && point.time <= endMs) {
      series.push({ t: Math.max(point.time, startMs), v: value });
    }
  }
  const last = series[series.length - 1];
  if (last && last.t < endMs) {
    series.push({ t: endMs, v: last.v });
  }
  return series;
}

/**
 * Combines several state series into one list of segments, evaluating `combine`
 * for every interval between two change times. Intervals where `combine`
 * returns undefined (no data) are left out.
 */
export function buildSegments(
  series: Array<HistoryPoint[] | undefined>,
  startMs: number,
  endMs: number,
  combine: (states: Array<string | undefined>) => string | undefined,
): Segment[] {
  const breaks = new Set<number>([startMs, endMs]);
  for (const points of series) {
    for (const point of points ?? []) {
      if (point.time > startMs && point.time < endMs) {
        breaks.add(point.time);
      }
    }
  }
  const times = [...breaks].sort((left, right) => left - right);
  const segments: Segment[] = [];
  for (let index = 0; index < times.length - 1; index += 1) {
    const value = combine(series.map((points) => stateAt(points, times[index])));
    if (value === undefined) {
      continue;
    }
    const previous = segments[segments.length - 1];
    if (previous && previous.value === value && previous.end === times[index]) {
      previous.end = times[index + 1];
    } else {
      segments.push({ start: times[index], end: times[index + 1], value });
    }
  }
  return segments;
}

/**
 * Axis shared by all micro trends of one quantity in the whole house (CURRENT_SPEC.md,
 * Historie a grafy): the minimum and maximum of every sample of every room, rounded down
 * and up to `step`. When all samples are the same multiple of `step`, the axis grows by one
 * step on each side so the flat line sits in the middle.
 */
export function sharedAxis(
  series: Array<Array<number | undefined> | undefined>,
  step: number,
): TrendAxis | undefined {
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (const values of series) {
    for (const value of values ?? []) {
      if (value !== undefined && Number.isFinite(value)) {
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
  }
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || step <= 0) {
    return undefined;
  }
  let low = Math.floor(minimum / step) * step;
  let high = Math.ceil(maximum / step) * step;
  if (high - low < step) {
    low -= step;
    high += step;
  }
  return { min: low, max: high };
}

/** Maps samples onto a shared axis as 0 (bottom) .. 1 (top). */
export function normalizeToAxis(
  values: Array<number | undefined>,
  axis: TrendAxis,
): Array<number | undefined> {
  const range = axis.max - axis.min;
  return values.map((value) =>
    value === undefined || range <= 0
      ? undefined
      : Math.min(1, Math.max(0, (value - axis.min) / range)),
  );
}

/**
 * Smooths a series with a moving average over `windowMs` (5 minutes): the series is held between its samples, averaged on a
 * one-minute grid (the window shrinks at the ends) and thinned to at most `maxPoints` points. A sensor that reports every
 * 5 minutes in whole numbers (PM2.5) or flickers by a unit (CO₂) draws a calm line instead of a jagged one.
 */
export function smoothSeries(
  points: Array<{ t: number; v: number }>,
  windowMs = 5 * 60_000,
  maxPoints = 720,
): Array<{ t: number; v: number }> {
  if (points.length < 2) {
    return points;
  }
  const minute = 60_000;
  const start = points[0].t;
  const end = points[points.length - 1].t;
  const count = Math.max(2, Math.floor((end - start) / minute) + 1);
  // Hold the last sample on every minute of the grid.
  const grid: number[] = [];
  let index = 0;
  for (let step = 0; step < count; step += 1) {
    const time = step === count - 1 ? end : start + step * minute;
    while (index + 1 < points.length && points[index + 1].t <= time) {
      index += 1;
    }
    grid.push(points[index].v);
  }
  const half = Math.max(0, Math.floor(windowMs / minute / 2));
  const prefix = [0];
  for (const value of grid) {
    prefix.push(prefix[prefix.length - 1] + value);
  }
  const every = Math.max(1, Math.ceil(count / maxPoints));
  const steps: number[] = [];
  for (let step = 0; step < count - 1; step += every) {
    steps.push(step);
  }
  steps.push(count - 1);
  const smoothed = steps.map((step) => {
    const from = Math.max(0, step - half);
    const to = Math.min(count - 1, step + half);
    return { t: step === count - 1 ? end : start + step * minute, v: (prefix[to + 1] - prefix[from]) / (to - from + 1) };
  });
  return smoothed;
}
