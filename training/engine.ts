import type { DailyPlan, ExerciseSet, WorkoutLog, WorkoutPlan } from '../types';

export type Change = { day: number; slot: number; before: string; after: string };
export type Candidate = { name: string; target: string };
export type Review = {
  summary: string;
  decisions: { index: number; choice: 'suggest' | 'hold'; reason: string }[];
};
export type Row = { kg: string; count: string; done: boolean };
export type Move = ReturnType<typeof parseMove>;
export type Draft = {
  id: string;
  start: number;
  until: number;
  day: string;
  title: string;
  items: (Move & { rows: Row[]; last: ExerciseSet[]; tip: string })[];
};
const bounded = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const weekdays = '日一二三四五六';
export const weekday = (d = new Date()) => '周' + weekdays.charAt(d.getDay());
export const sameDay = (a: string, b: string) =>
  a.replace('星期', '周').replace('天', '日') === b.replace('星期', '周').replace('天', '日');
export const isRest = (d: DailyPlan) =>
  !d.exercises.length || d.exercises.every((x) => /^(休息|休息日|不训练)$/.test(x.trim()));
export const dayIndex = (plan: WorkoutPlan, day: string) => {
  const idx = plan.schedule.findIndex((d) => sameDay(d.day, day));
  return idx < 0 ? 0 : idx;
};
export function fallback(logs: WorkoutLog[]): DailyPlan {
  const last = logs.find((l) => l.exercises?.length);
  return {
    day: weekday(),
    focus: last?.title || '全身基础训练',
    notes: '',
    duration: last?.duration || 25,
    exercises: last
      ? last.exercises.map((e) =>
          e.type === 'cardio'
            ? e.name + ' ' + Math.round((e.sets[0]?.duration || 1) * 60) + '秒'
            : e.name + ' ' + (e.sets.length || 3) + '×8-10',
        )
      : ['徒手深蹲 3×8-10', '俯卧撑 3×6-10', '平板支撑 3×30秒'],
  };
}

// Accept old free-text plans as well as the canonical form written on approval.
export function parseMove(raw: string) {
  const rest = raw.match(/(?:组间)?休息\s*(\d+)\s*(秒|分钟)?/);
  const body = raw.replace(/(?:组间)?休息\s*\d+\s*(?:秒|分钟)?/g, '');
  const kg = body.match(/(\d+(?:\.\d+)?)\s*(kg|公斤|千克)/i);
  const text = body.replace(kg?.[0] || '', '').trim();
  const scheme = text.match(
    /(\d+)\s*(?:组\s*(?:[×xX*，,、／/]\s*)?(?:每组\s*)?|[×xX*]\s*)(\d+)(?:\s*[-~～至–]\s*(\d+))?\s*(次|秒|分钟|分)?/,
  );
  const time = text.match(/(\d+)\s*(分钟|秒|分)/);
  const name =
    text
      .split(/\d+\s*(?:组|[×xX*]|分钟|秒|分|次)/)[0]!
      .replace(/[\s，,：（(·|:、\-）)]+$/g, '')
      .trim() || raw.trim();
  const timed = !!time || (/跑步|慢跑|骑行|椭圆机|平板支撑|快走/.test(name) && !scheme);
  const sec = time ? Number(time[1]) * (time[2] === '秒' ? 1 : 60) : name.includes('支撑') ? 30 : 600;
  const min = bounded(Number(scheme?.[2] || text.match(/(\d+)次/)?.[1] || 8), 1, 999);
  const max = bounded(Number(scheme?.[3] || (scheme ? min : Math.max(min, 10))), min, 999);
  const sets = bounded(Number(scheme?.[1] || text.match(/(\d+)组/)?.[1] || (timed ? 1 : 3)), 1, 30);
  const pause = rest ? Number(rest[1]) * (rest[2] === '分钟' ? 60 : 1) : 90;
  return {
    name,
    sets,
    min,
    max,
    timed,
    sec,
    rest: bounded(pause, 0, 900),
    kg: kg ? Number(kg[1]) : undefined,
  };
}
export const label = (m: Move, kg = m.kg) =>
  [
    !m.timed && kg !== undefined ? kg + ' kg' : '',
    m.sets + '×' + (m.timed ? m.sec + '秒' : m.min === m.max ? m.min : m.min + '–' + m.max),
  ]
    .filter(Boolean)
    .join(' · ');
export const clean = (name: string) => name.replace(/\s/g, '').toLowerCase();

export function history(logs: WorkoutLog[], move: Move) {
  for (const log of logs) {
    const sets = log.exercises.flatMap((e) =>
      clean(e.name) === clean(move.name) && (e.type === 'cardio') === move.timed ? e.sets : [],
    );
    if (sets.length) return sets;
  }
  return [];
}
export function recommend(m: Move, last: ExerciseSet[]) {
  const first = last[0];
  if (!first) return { tip: '首次记录，请按实际能力填写。', weight: m.kg, raise: false };
  if (m.timed) return { tip: '按实际完成时长记录。', weight: undefined, raise: false };
  const kg = first.weight;
  const same = last.every((s) => Number.isFinite(s.reps) && s.weight === kg);
  const all = last.length >= m.sets && last.every((s) => s.reps >= m.max);
  const assisted = /辅助|助力|减重|弹力带/.test(m.name);
  if (m.kg !== undefined && m.kg !== kg)
    return { tip: '沿用已确认目标，可按当天状态修改。', weight: m.kg, raise: false };
  if (!same || assisted)
    return { tip: '沿用上次各组数据，按实际表现调整。', weight: undefined, raise: false };
  if (last.length < m.sets || last.some((s) => s.reps < m.min)) {
    return { tip: '未完成全部目标组次，先保持负重或适当减轻。', weight: kg, raise: false };
  }
  if (all && kg >= 2 && kg < 999) {
    const weight = Math.floor((kg + Math.min(2.5, kg * 0.05)) * 10 + 1e-8) / 10;
    return {
      tip: '各组均达到上限。若动作稳定，可尝试 ' + weight + ' kg，按器械档位调整。',
      weight,
      raise: weight > kg,
    };
  }
  return {
    tip: all ? '已完成目标，保持动作质量。' : '维持负重，优先把未达上限的组多做 1 次。',
    weight: kg,
    raise: false,
  };
}
export function begin(day: DailyPlan, logs: WorkoutLog[]): Draft {
  return {
    id: crypto.randomUUID(),
    start: Date.now(),
    until: 0,
    day: day.day,
    title: day.focus,
    items: day.exercises.map((raw) => {
      const m = parseMove(raw);
      const last = history(logs, m);
      const { tip } = recommend(m, last);
      const rows = Array.from({ length: m.sets }, (_, i) => {
        const prev = last[i] || last.at(-1);
        return {
          kg: String(m.kg ?? prev?.weight ?? 0),
          count: String(
            m.timed
              ? m.sec
              : m.kg !== undefined && m.kg !== prev?.weight
                ? m.min
                : bounded(prev?.reps || m.min, m.min, m.max),
          ),
          done: false,
        };
      });
      return { ...m, last, tip, rows };
    }),
  };
}
export const valid = (r: Row, timed: boolean) =>
  /^\d+$/.test(r.count) &&
  +r.count > 0 &&
  +r.count <= (timed ? 86400 : 999) &&
  (timed || (/^\d+(\.\d{1,2})?$/.test(r.kg) && +r.kg <= 1500));
export function finish(draft: Draft, now = Date.now()): WorkoutLog {
  const exercises = draft.items
    .map((m) => ({
      name: m.name,
      type: m.timed ? ('cardio' as const) : ('strength' as const),
      sets: m.rows
        .filter((r) => r.done && valid(r, m.timed))
        .map((r) =>
          m.timed ? { weight: 0, reps: 0, duration: +r.count / 60 } : { weight: +r.kg, reps: +r.count },
        ),
    }))
    .filter((e) => e.sets.length);
  if (!exercises.length) throw new Error('No completed sets');
  return {
    id: draft.id,
    sessionId: draft.id,
    date: new Date(draft.start).toISOString(),
    title: draft.title,
    planDay: draft.day,
    duration: Math.max(1, Math.round((now - draft.start) / 60000)),
    calories: 0,
    notes: '',
    exercises,
  };
}
export function proposals(plan: WorkoutPlan, log: WorkoutLog) {
  const preferred = plan.schedule.findIndex((d) =>
    sameDay(d.day, log.planDay || weekday(new Date(log.date))),
  );
  return log.exercises
    .flatMap((e) => {
      const options = plan.schedule
        .flatMap((d, day) =>
          d.exercises.map((before, slot) => ({ day, slot, before, move: parseMove(before) })),
        )
        .filter((x) => clean(x.move.name) === clean(e.name) && !x.move.timed && e.type === 'strength');
      const found =
        options.find((x) => x.day === preferred) || (options.length === 1 ? options[0] : undefined);
      if (!found) return [];
      const { day, slot, before, move } = found;
      const { tip, weight, raise } = recommend(move, e.sets);
      if (
        weight === undefined ||
        !weight ||
        (!raise && weight === move.kg) ||
        e.sets.length < move.sets ||
        e.sets.some((s) => s.reps < move.min) ||
        /辅助|助力|减重|弹力带/.test(move.name)
      )
        return [];
      const target = label(move, weight);
      // Keep coaching notes and equipment hints on legacy plan strings.
      const after =
        move.kg === undefined
          ? before + ' · ' + weight + ' kg'
          : before.replace(/\d+(?:\.\d+)?\s*(kg|公斤|千克)/i, weight + ' kg');
      return [{ day, slot, before, after, tip, name: e.name, target }];
    })
    .filter((v, i, a) => a.findIndex((x) => x.day === v.day && x.slot === v.slot) === i)
    .slice(0, 24);
}
export const volume = (log: WorkoutLog) =>
  Math.round(
    log.exercises.reduce(
      (sum, e) => sum + e.sets.reduce((n, s) => n + (s.weight || 0) * (s.reps || 0), 0),
      0,
    ) * 100,
  ) / 100;
