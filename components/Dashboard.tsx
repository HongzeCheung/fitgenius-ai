import React, { useMemo } from 'react';
import { WorkoutLog, UserProfile } from '../types';
import { ActivityIcon, CalendarIcon, DumbbellIcon } from './Icons';

interface DashboardProps {
  logs: WorkoutLog[];
  profile: UserProfile;
}

export const Dashboard: React.FC<DashboardProps> = ({ logs }) => {
  const safeLogs = useMemo(() => (Array.isArray(logs) ? logs : []), [logs]);
  const totalWorkouts = safeLogs.length;
  const totalMinutes = useMemo(
    () => safeLogs.reduce((total, log) => total + (Number(log.duration) || 0), 0),
    [safeLogs]
  );

  const calorieGoal = 500;
  const durationGoal = 60;
  const chartData = useMemo(() => {
    const groupedByDay = safeLogs.reduce<Record<string, { calories: number; minutes: number }>>((acc, log) => {
      const dayKey = new Date(log.date).toDateString();
      const dayEntry = acc[dayKey] || { calories: 0, minutes: 0 };
      dayEntry.calories += Number(log.calories) || 0;
      dayEntry.minutes += Number(log.duration) || 0;
      acc[dayKey] = dayEntry;
      return acc;
    }, {});

    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - index));
      const dayData = groupedByDay[date.toDateString()] || { calories: 0, minutes: 0 };

      return {
        name: date.toLocaleDateString('zh-CN', { weekday: 'short' }).replace('周', ''),
        calories: dayData.calories,
        minutes: dayData.minutes,
      };
    });
  }, [safeLogs]);

  const todayStats = chartData[chartData.length - 1] || { calories: 0, minutes: 0 };
  const calorieProgress = Math.min((todayStats.calories / calorieGoal) * 100, 100);
  const durationProgress = Math.min((todayStats.minutes / durationGoal) * 100, 100);
  const overallProgress = Math.round((calorieProgress + durationProgress) / 2);
  const ringProgress = Math.max(0, Math.min(overallProgress, 100));
  const ringRadius = 58;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - ringProgress / 100);
  const weeklyMax = Math.max(...chartData.map(item => item.minutes), durationGoal, 1);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-950">今日活动</h3>
            <p className="mt-1 text-xs text-slate-500">完成每日目标，保持训练节奏</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-500 shadow-sm">
            <CalendarIcon className="h-3.5 w-3.5" />
            {new Date().toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })}
          </span>
        </div>

        <div className="grid gap-6 p-5 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center sm:p-6">
          <div className="relative mx-auto h-36 w-36">
            <svg className="h-full w-full" viewBox="0 0 144 144" aria-hidden="true">
              <circle
                cx="72"
                cy="72"
                r={ringRadius}
                fill="none"
                stroke="#f1f5f9"
                strokeWidth="10"
              />
              <circle
                cx="72"
                cy="72"
                r={ringRadius}
                fill="none"
                stroke="#0f172a"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-[stroke-dashoffset] duration-700 ease-out"
                transform="rotate(-90 72 72)"
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <ActivityIcon className="mb-1 h-4 w-4 text-slate-400" />
              <span className="text-2xl font-semibold tracking-tight text-slate-950">{overallProgress}%</span>
              <span className="text-[11px] text-slate-400">今日完成</span>
            </div>
          </div>

          <div className="space-y-5">
            {[
              { label: '活动消耗', value: todayStats.calories, target: calorieGoal, unit: 'kcal', progress: calorieProgress },
              { label: '锻炼时长', value: todayStats.minutes, target: durationGoal, unit: 'min', progress: durationProgress },
            ].map(metric => (
              <div key={metric.label}>
                <div className="mb-2 flex items-end justify-between">
                  <span className="text-xs font-medium text-slate-600">{metric.label}</span>
                  <span className="text-xs text-slate-500">
                    <strong className="font-semibold text-slate-950">{metric.value}</strong> / {metric.target} {metric.unit}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-slate-950 transition-all duration-700"
                    style={{ width: `${metric.progress}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-slate-200 px-5 py-4 sm:px-6">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">近 7 天训练时长</span>
            <span className="text-[11px] text-slate-400">单位：分钟</span>
          </div>
          <div className="grid h-20 grid-cols-7 items-end gap-2 sm:gap-3">
            {chartData.map((day, index) => {
              const height = day.minutes === 0 ? 4 : Math.max((day.minutes / weeklyMax) * 52, 8);
              const isToday = index === chartData.length - 1;
              return (
                <div key={`${day.name}-${index}`} className="flex h-full flex-col items-center justify-end gap-2">
                  <div
                    className={`w-full max-w-8 rounded-sm transition-all ${isToday ? 'bg-slate-950' : 'bg-slate-200'}`}
                    style={{ height: `${height}px` }}
                    title={`${day.name}：${day.minutes} 分钟`}
                  />
                  <span className={`text-[10px] ${isToday ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>{day.name}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <DumbbellIcon className="h-4 w-4" />
          </div>
          <p className="text-xs font-medium text-slate-500">累计训练</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
            {totalWorkouts} <span className="text-sm font-normal text-slate-400">次</span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m5-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
            </svg>
          </div>
          <p className="text-xs font-medium text-slate-500">总投入时长</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
            {totalMinutes} <span className="text-sm font-normal text-slate-400">分钟</span>
          </p>
        </div>
      </div>
    </div>
  );
};
