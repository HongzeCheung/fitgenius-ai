import type { ExerciseLog } from '../types';

export const CARDIO_CATEGORIES = [
  { id: 'running', name: '跑步', icon: '🏃‍♂️', baseMET: 8.0 },
  { id: 'incline', name: '跑步机爬坡', icon: '⛰️', baseMET: 6.0 },
  { id: 'stairmaster', name: '楼梯机', icon: '🪜', baseMET: 9.0 },
  { id: 'rowing', name: '划船机', icon: '🚣', baseMET: 7.0 },
  { id: 'elliptical', name: '椭圆机', icon: '🎡', baseMET: 5.5 },
  { id: 'other', name: '其他有氧', icon: '⚡', baseMET: 5.0 },
];
export const STRENGTH_SET_DURATION = 1.5;

// Same MET assumptions for guided and manual logs. Cap active minutes at elapsed time.
export function estimateEnergy(exercises: ExerciseLog[], minutes: number, kg: number) {
  if (!exercises.length) return Math.round((4 * minutes * kg) / 60);
  let active = 0;
  let effort = 0;
  for (const ex of exercises) {
    for (const s of ex.sets) {
      const duration = ex.type === 'cardio' ? s.duration || 0 : STRENGTH_SET_DURATION;
      let met =
        ex.type === 'strength'
          ? 4.5
          : (CARDIO_CATEGORIES.find((c) => c.id === ex.cardioCategory)?.baseMET ?? 5);
      if (ex.cardioCategory === 'running' && s.speed) met += (s.speed - 8) * 0.5;
      if (ex.cardioCategory === 'incline' && s.incline) met += s.incline * 0.4;
      if (ex.cardioCategory === 'stairmaster' && s.level) met += s.level * 0.3;
      active += duration;
      effort += met * duration;
    }
  }
  const rest = Math.max(0, minutes - active);
  if (active > minutes) effort *= minutes / active;
  return Math.round(((effort + 2.5 * rest) * kg) / 60);
}
