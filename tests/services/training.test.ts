import { describe, it, expect } from 'vitest';
import {
  begin,
  finish,
  history,
  parseMove,
  proposals,
  recommend,
  valid,
  volume,
} from '../../training/engine';
import { estimateEnergy } from '../../training/energy';
import { GoalType } from '../../types';

const day = {
  day: '周五',
  focus: '上肢',
  exercises: ['杠铃卧推 3×8-10，休息90秒', '平板支撑 2组×30秒'],
  duration: 30,
  notes: '',
};
const plan = { title: '一周', goal: GoalType.MUSCLE_GAIN, schedule: [day] };
const sets = [10, 10, 10].map((reps) => ({ weight: 60, reps }));
const move = parseMove(day.exercises[0]!);
const log = {
  id: 'one',
  planDay: day.day,
  date: '2026-12-20',
  title: '训练',
  calories: 45,
  duration: 30,
  notes: '',
  exercises: [{ name: move.name, type: 'strength' as const, sets }],
};
describe('guided training', () => {
  it('parses time, range, localized separators and rests independently', () => {
    expect(parseMove('杠铃卧推（4组×8～12次） 休息2分钟')).toMatchObject({
      name: '杠铃卧推',
      sets: 4,
      min: 8,
      max: 12,
      rest: 120,
      timed: false,
    });
    expect(parseMove(day.exercises[1]!)).toMatchObject({ name: '平板支撑', sets: 2, timed: true, sec: 30 });
    expect(parseMove('慢跑 15分钟')).toMatchObject({ sets: 1, sec: 900, timed: true });
  });
  it('does not change history until a recommendation is accepted', () => {
    const d = begin(day, [log]);
    expect(d.items[0]?.rows[0]).toEqual({ kg: '60', count: '10', done: false });
    expect(recommend(move, sets)).toMatchObject({ weight: 62.5, raise: true });
    const change = proposals(plan, log)[0]!;
    expect(parseMove(change.after)).toMatchObject({ name: '杠铃卧推', kg: 62.5, sets: 3, min: 8, max: 10 });
    const next = begin({ ...day, exercises: [change.after] }, [log]);
    expect(next.items[0]?.rows[0]).toMatchObject({ kg: '62.5', count: '8' });
    expect(proposals({ ...plan, schedule: [{ ...day, exercises: [change.after] }] }, log)).toHaveLength(0);
  });
  it('never raises after missing sets, uneven loads, missed reps, or assisted work', () => {
    expect(recommend(move, sets.slice(0, 1)).raise).toBe(false);
    expect(recommend(move, [...sets, { weight: 55, reps: 10 }]).raise).toBe(false);
    expect(recommend(move, [...sets, { weight: 60, reps: 7 }]).raise).toBe(false);
    expect(recommend({ ...move, name: '辅助引体向上' }, sets).raise).toBe(false);
    expect(
      recommend(
        move,
        sets.map((s) => ({ ...s, weight: 0 })),
      ).raise,
    ).toBe(false);
  });
  it('counts completed sets only and retains session identity on retry', () => {
    const d = begin(day, [log]);
    expect(() => finish(d)).toThrow();
    d.items[0]!.rows[1]!.done = true;
    d.items[1]!.rows[0]!.done = true;
    const result = finish(d, d.start + 120000);
    expect(result.duration).toBe(2);
    expect(result.exercises[0]?.sets).toHaveLength(1);
    expect(result.exercises[1]?.sets[0]?.duration).toBe(0.5);
    expect(volume(result)).toBe(600);
    expect(finish(d).sessionId).toBe(result.sessionId);
    expect(estimateEnergy(result.exercises, 2, 75)).toBeGreaterThan(0);
  });
  it('looks up the same exercise and mode only, including repeated entries', () => {
    const ex = log.exercises[0]!;
    expect(history([{ ...log, exercises: [ex, ex] }], move)).toHaveLength(6);
    expect(history([log], { ...move, timed: true })).toHaveLength(0);
    expect(history([log], { ...move, name: '上斜卧推' })).toHaveLength(0);
  });
  it('rejects invalid sets and allows zero external load', () => {
    const r = { kg: '0', count: '8', done: false };
    expect(valid(r, false)).toBe(true);
    expect(valid({ ...r, count: '0' }, false)).toBe(false);
    expect(valid({ ...r, kg: '-5' }, false)).toBe(false);
  });
});
