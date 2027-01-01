import { estimateEnergy } from './training/energy';
import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Auth } from './components/Auth';
import { Training } from "./training/Training";
import { WorkoutPlan, WorkoutLog, UserProfile, GoalType } from './types';
import { HomeIcon, DumbbellIcon, BrainIcon, UserIcon, PlusIcon, CloseIcon, CloudIcon, SyncIcon, CheckCircleIcon, AnalysisIcon, LogOutIcon, GithubIcon, ActivityIcon } from './components/Icons';
import { backend } from './services/backend';
import { AUTH_LOGOUT_EVENT } from './services/http';
import { Spinner } from './components/Spinner';
import { initMonitoring, setUser, clearUser, trackUserAction } from './services/monitoring';
import { initWebVitals } from './services/webVitals';

const Dashboard = lazy(() => import('./components/Dashboard').then(module => ({ default: module.Dashboard })));
const WorkoutLogger = lazy(() => import('./components/WorkoutLogger').then(module => ({ default: module.WorkoutLogger })));
const AICoach = lazy(() => import('./components/AICoach').then(module => ({ default: module.AICoach })));
const AnalysisReport = lazy(() => import('./components/AnalysisReport').then(module => ({ default: module.AnalysisReport })));
const ExerciseDetail = lazy(() => import('./components/ExerciseDetail').then(module => ({ default: module.ExerciseDetail })));

const InlineLoader: React.FC<{ label: string; compact?: boolean }> = ({ label, compact = false }) => (
  <div className={`flex flex-col items-center justify-center space-y-4 ${compact ? 'py-12' : 'min-h-[320px]'}`}>
    <Spinner />
    <p className="text-slate-500 font-medium animate-pulse text-sm">{label}</p>
  </div>
);

const matrixGlyphPool = '01アイウエオカキクケコサシスセソZXCVBNM#%';

const matrixColumns = Array.from({ length: 16 }, (_, index) => ({
  left: `${index * 6.2 + 1}%`,
  delay: `${index * -0.07}s`,
  duration: `${0.9 + (index % 5) * 0.16}s`,
  content: Array.from({ length: 18 }, (_, glyphIndex) =>
    matrixGlyphPool[(index * 5 + glyphIndex * 3) % matrixGlyphPool.length]
  ).join(''),
}));

const App: React.FC = () => {
  // 初始化监控 (仅执行一次)
  useEffect(() => {
    initMonitoring();
    initWebVitals();
  }, []);

  // State
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [activeView, setActiveView] = useState<'dashboard' | 'coach' | 'report' | 'exercises'>('dashboard');
  const [reviewId, setReviewId] = useState('');
  const openReview = (id = '') => {
    setReviewId(id);
    setActiveView('report');
  };
  const [plan, setPlan] = useState<WorkoutPlan | null>(null);
  const [owner, setOwner] = useState('');
  useEffect(() => { document.querySelector('main')?.scrollTo(0,0); }, [activeView]);
  const [logs, setLogs] = useState<WorkoutLog[]>([]);
  const [isLoggerOpen, setIsLoggerOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile>({
    name: '运动家',
    age: 28,
    weight: 75,
    height: 180,
    goal: GoalType.MUSCLE_GAIN,
    fitnessLevel: '中级',
    weightHistory: []
  });
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isAppLoading, setIsAppLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [isHydratingSession, setIsHydratingSession] = useState(false);
  const [isEntryTransitionActive, setIsEntryTransitionActive] = useState(false);
  const sortedLogs = useMemo(
    () => [...logs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
    [logs]
  );
  const reviewIndex = Math.max(0, sortedLogs.findIndex(log => log.id === reviewId));
  const dashboardStats = useMemo(() => {
    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setHours(0, 0, 0, 0);
    weekStart.setDate(weekStart.getDate() - 6);

    const weekLogs = sortedLogs.filter(log => new Date(log.date) >= weekStart);
    const todayKey = now.toDateString();
    const todayLogs = sortedLogs.filter(log => new Date(log.date).toDateString() === todayKey);
    const sum = (entries: WorkoutLog[], key: 'duration' | 'calories') =>
      entries.reduce((total, log) => total + (Number(log[key]) || 0), 0);

    return {
      weekWorkouts: weekLogs.length,
      weekDuration: sum(weekLogs, 'duration'),
      weekCalories: sum(weekLogs, 'calories'),
      todayDuration: sum(todayLogs, 'duration'),
      todayCalories: sum(todayLogs, 'calories'),
    };
  }, [sortedLogs]);

  const hydrateSessionData = async (surfaceSyncState = true) => {
    if (!backend.hasToken()) {
      setIsAuthenticated(false);
      setIsHydratingSession(false);
      return;
    }

    setIsHydratingSession(true);
    if (surfaceSyncState) {
      setSyncStatus('syncing');
    }

    try {
      const [logsResult, profileResult, planResult] = await Promise.allSettled([
        backend.getWorkoutLogs(),
        backend.getUserProfile(),
        backend.getActivePlan(),
      ]);

      if (logsResult.status === 'fulfilled' && logsResult.value) {
        setLogs(logsResult.value);
      }
      if (profileResult.status === 'fulfilled' && profileResult.value) {
        setProfile(profileResult.value);
        setOwner(profileResult.value._id || '');
      }

      if (planResult.status === 'fulfilled') setPlan(planResult.value);
      if (surfaceSyncState) {
        setSyncStatus('synced');
        window.setTimeout(() => {
          setSyncStatus(current => (current === 'synced' ? 'idle' : current));
        }, 1500);
      }
    } catch (e) {
      console.error('Initialization failed', e);
      if (surfaceSyncState) {
        setSyncStatus('error');
      }
    } finally {
      setIsHydratingSession(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const loadExistingSession = async () => {
      const restored = await backend.restoreSession();
      if (cancelled) return;

      setIsAuthenticated(restored);
      if (restored) await hydrateSessionData(false);
      if (!cancelled) setIsAppLoading(false);
    };

    void loadExistingSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleSessionExpired = () => {
      setIsAuthenticated(false);
      setLogs([]);
      setOwner('');
      setPlan(null);
      setActiveView('dashboard');
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, handleSessionExpired);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, handleSessionExpired);
  }, []);

  useEffect(() => {
    if (!isEntryTransitionActive) return;

    const timeoutId = window.setTimeout(() => {
      setIsEntryTransitionActive(false);
    }, 1450);

    return () => window.clearTimeout(timeoutId);
  }, [isEntryTransitionActive]);

  const handleAuthSuccess = async () => {
    setIsAuthenticated(true);
    setActiveView('dashboard');
    setIsEntryTransitionActive(true);
    
    // 设置用户上下文用于监控
    const token = backend.hasToken();
    if (token) {
      setUser('user_' + Date.now(), profile.name);
    }
    
    // 追踪登录事件
    trackUserAction('user_login', { timestamp: new Date().toISOString() });
    
    void hydrateSessionData();
  };

  const handleLogout = async () => {
    // 追踪登出事件
    trackUserAction('user_logout');
    
    // 清除监控用户上下文
    clearUser();
    
    try {
      await backend.logout();
    } catch (error) {
      console.warn('Server logout failed; local session was cleared.', error);
    } finally {
      setIsAuthenticated(false);
      setLogs([]);
      setOwner('');
      setPlan(null);
      setActiveView('dashboard');
    }
  };

  const handleAddLog = async (newLog: WorkoutLog) => {
    setSyncStatus('syncing');
    
    // 追踪训练记录添加
    trackUserAction('workout_log_added', {
      duration: newLog.duration,
      calories: newLog.calories,
      exerciseCount: newLog.exercises.length,
    });
    
    try {
        await backend.addWorkoutLog(newLog);
        
        setLogs(prevLogs => {
            const newLogDate = new Date(newLog.date).toDateString();
            const existingIndex = prevLogs.findIndex(l => !l.sessionId && new Date(l.date).toDateString() === newLogDate);

            if (existingIndex >= 0) {
                const updatedLogs = [...prevLogs];
                const existing = updatedLogs[existingIndex];
                if (existing) {
                    updatedLogs[existingIndex] = {
                        ...existing,
                        duration: (existing.duration || 0) + newLog.duration,
                        calories: (existing.calories || 0) + newLog.calories,
                        exercises: [...(existing.exercises || []), ...newLog.exercises],
                        notes: existing.notes + (newLog.notes ? ` | ${newLog.notes}` : '')
                    };
                }
                return updatedLogs;
            } else {
                return [newLog, ...prevLogs];
            }
        });

        setSyncStatus('synced');
        setTimeout(() => setSyncStatus('idle'), 3000);
    } catch (e) {
        console.error(e);
        setSyncStatus('error');
        throw e;
    }
  };

  const saveSession = async (log: WorkoutLog) => {
    const saved = await backend.saveSession({ ...log, calories: estimateEnergy(log.exercises, log.duration, profile.weight) });
    setLogs(prev => [saved, ...prev.filter(l => l.sessionId !== saved.sessionId)]);
  };

  const handleProfileUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSyncStatus('syncing');
    try {
        await backend.saveUserProfile(profile);
        setIsProfileOpen(false);
        setSyncStatus('synced');
        setTimeout(() => setSyncStatus('idle'), 3000);
    } catch (e) {
        setSyncStatus('error');
    }
  };

  // 数字校验辅助函数
  const handleNumericInput = (val: string, key: keyof UserProfile) => {
    const numeric = val.replace(/[^\d]/g, '');
    if (numeric || val === '') {
       setProfile({...profile, [key]: numeric === '' ? 0 : parseInt(numeric)});
    }
  };

  if (isAppLoading) {
      return (
          <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center space-y-4">
              <Spinner />
              <p className="text-slate-500 font-medium animate-pulse text-sm">正在载入健身时空...</p>
          </div>
      )
  }

  if (!isAuthenticated) {
      return <Auth onSuccess={handleAuthSuccess} />;
  }

  const renderContent = () => {
    switch (activeView) {
      case 'dashboard':
        return (
          <div className="space-y-6 animate-fade-in pb-4">
            {owner && !isHydratingSession && <Training key={owner} owner={owner} plan={plan} logs={sortedLogs} save={saveSession} onReview={openReview}
              adopt={async day => setPlan(await backend.saveActivePlan({
                title: day.focus, goal: profile.goal, schedule: [day],
              }, true))} />}
            {!owner && !isHydratingSession && <button onClick={()=>void hydrateSessionData()}>无法加载训练资料，点击重试</button>}
            <Dashboard logs={sortedLogs} profile={profile} />
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-950">
                      <svg className="w-4 h-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      近期记录
                  </h3>
                  <span className="text-xs text-slate-500">最近 10 条</span>
                </div>
                <div>
                  {isHydratingSession && sortedLogs.length === 0 && (
                      <div className="space-y-3 p-5">
                        {Array.from({ length: 3 }).map((_, index) => (
                          <div
                            key={index}
                            className="h-16 rounded-lg border border-slate-200 bg-slate-50 animate-pulse"
                          />
                        ))}
                      </div>
                  )}
                  {!isHydratingSession && sortedLogs.length === 0 && (
                      <div className="px-6 py-14 text-center">
                        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500">
                          <DumbbellIcon className="h-5 w-5" />
                        </div>
                        <p className="text-sm font-medium text-slate-800">还没有训练记录</p>
                        <p className="mt-1 text-xs text-slate-500">点击“记录训练”添加你的第一次训练。</p>
                      </div>
                  )}
                  {sortedLogs.slice(0, 10).map((log, idx) => (
                    <button key={log.id} onClick={() => openReview(log.id)} aria-label={`复盘 ${log.title}`} className={`flex w-full text-left items-center justify-between px-5 py-4 hover:bg-slate-50 transition-colors ${idx !== Math.min(sortedLogs.length, 10) - 1 ? 'border-b border-slate-100' : ''}`}>
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 shadow-sm">
                            <DumbbellIcon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-950">{log.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500">{new Date(log.date).toLocaleDateString('zh-CN', {month:'short', day:'numeric'})} · {log.exercises?.length || 0} 个动作</p>
                        </div>
                      </div>
                      <div className="ml-4 shrink-0 text-right">
                          <p className="text-sm font-medium text-slate-800">{log.duration} <span className="text-xs font-normal text-slate-500">分钟</span></p>
                          <p className="text-xs text-slate-500">{log.calories} kcal</p>
                      </div>
                    </button>
                  ))}
                </div>
            </div>
          </div>
        );
      case 'coach':
        return <AICoach profile={profile} logs={sortedLogs} onPlanSaved={setPlan} />;
      case 'report':
        return <AnalysisReport key={sortedLogs[reviewIndex]?.id} logs={sortedLogs.slice(reviewIndex)} historical={reviewIndex>0} plan={plan} review={backend.review}
          back={()=>setActiveView('dashboard')} apply={async changes=>{
            if (!plan) throw new Error('Missing plan');
            setPlan(await backend.adjust(plan,changes));
          }} />;
      case 'exercises':
        return <ExerciseDetail logs={logs} />;
      default:
        return null;
    }
  };

  return (
    <div className={`app-runtime-shell flex h-screen flex-col overflow-hidden bg-slate-50 font-sans text-slate-800 ${isEntryTransitionActive ? 'app-runtime-shell-entry' : ''}`}>
      <header className="sticky top-0 z-30 h-16 shrink-0 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md">
          <div className="mx-auto flex h-full w-full max-w-7xl items-center justify-between gap-6">
            <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950 text-white shadow-sm">
                  <ActivityIcon className="h-4 w-4" />
                </div>
                <h1 className="text-base font-semibold tracking-tight text-slate-950">FitGenius</h1>
            </div>

            <nav className="hidden items-center gap-1 lg:flex" aria-label="主要导航">
              {[
                { id: 'dashboard', label: '首页', icon: HomeIcon },
                { id: 'exercises', label: '动作', icon: DumbbellIcon },
                { id: 'report', label: '洞察', icon: AnalysisIcon },
                { id: 'coach', label: 'AI 私教', icon: BrainIcon },
              ].map(item => {
                const Icon = item.icon;
                const selected = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => item.id === 'report' ? openReview() : setActiveView(item.id as typeof activeView)}
                    className={`inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors ${selected ? 'bg-slate-100 text-slate-950' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-950'}`}
                    aria-current={selected ? 'page' : undefined}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsLoggerOpen(true)}
                  className="hidden h-9 items-center gap-2 rounded-md bg-slate-950 px-3.5 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800 lg:inline-flex"
                >
                  <PlusIcon className="h-4 w-4" />
                  记录训练
                </button>
                <button 
                  onClick={() => setIsProfileOpen(true)}
                  className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-700 transition hover:bg-slate-200"
                  aria-label="打开个人资料"
                >
                  {profile.name ? profile.name.charAt(0) : <UserIcon className="w-4 h-4"/>}
                </button>
                <div className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-1 text-xs font-medium sm:flex">
                    {syncStatus === 'syncing' ? (
                        <>
                          <SyncIcon className="w-3.5 h-3.5 text-slate-600 animate-spin" />
                          <span className="text-slate-600">同步中</span>
                        </>
                    ) : syncStatus === 'synced' ? (
                        <>
                          <CheckCircleIcon className="w-3.5 h-3.5 text-emerald-500" />
                          <span className="text-emerald-500">已同步</span>
                        </>
                    ) : (
                        <>
                          <CloudIcon className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-400">云端</span>
                        </>
                    )}
                </div>
                <a 
                  href="https://github.com/HongzeCheung/fitgenius-ai" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="hidden rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 sm:block"
                  aria-label="打开 GitHub 仓库"
                >
                  <GithubIcon className="w-5 h-5" />
                </a>
            </div>
          </div>
      </header>

      <main className="custom-scrollbar relative flex-1 overflow-x-hidden overflow-y-auto px-4 pb-28 pt-6 sm:px-6 lg:pb-10 lg:pt-8">
        <div className={`mx-auto w-full ${activeView === 'dashboard' ? 'max-w-7xl' : 'max-w-5xl'}`}>
             <div className="mb-6 flex items-end justify-between">
              <div>
                <h2 className="text-2xl font-semibold tracking-tight text-slate-950">
                {activeView === 'dashboard' ? '行动' : 
                activeView === 'report' ? '洞察' :
                activeView === 'exercises' ? '动作库' :
                'AI 私教'}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                {activeView === 'dashboard' ? `${new Date().toLocaleDateString('zh-CN', {weekday: 'long', month: 'long', day: 'numeric'})}` : 
                activeView === 'report' ? "深度训练分析" :
                activeView === 'exercises' ? "动作与容量追踪" :
                "智能训练建议"}
                </p>
              </div>
              {activeView === 'dashboard' && (
                <p className="hidden text-xs text-slate-400 sm:block">数据最近同步于当前设备</p>
              )}
            </div>

            <div className={activeView === 'dashboard' ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-6' : ''}>
              <section className="min-w-0">
                <Suspense fallback={<InlineLoader label="正在载入模块..." />}>
                  {renderContent()}
                </Suspense>
              </section>

              {activeView === 'dashboard' && (
                <aside className="mt-6 hidden space-y-4 lg:mt-0 lg:block" aria-label="训练概览">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-slate-950">本周概览</h3>
                      <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-500">近 7 天</span>
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-slate-200">
                      {[
                        { label: '训练', value: dashboardStats.weekWorkouts, unit: '次' },
                        { label: '消耗', value: dashboardStats.weekCalories, unit: 'kcal' },
                        { label: '时长', value: dashboardStats.weekDuration, unit: 'min' },
                      ].map(stat => (
                        <div key={stat.label} className="px-3 first:pl-0 last:pr-0">
                          <p className="text-xs text-slate-500">{stat.label}</p>
                          <p className="mt-1 text-lg font-semibold tracking-tight text-slate-950">{stat.value}</p>
                          <p className="text-[10px] text-slate-400">{stat.unit}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h3 className="mb-5 text-sm font-semibold text-slate-950">今日目标</h3>
                    <div className="space-y-5">
                      {[
                        { label: '活动消耗', value: dashboardStats.todayCalories, target: 500, unit: 'kcal' },
                        { label: '锻炼时长', value: dashboardStats.todayDuration, target: 60, unit: 'min' },
                      ].map(goal => {
                        const progress = Math.min((goal.value / goal.target) * 100, 100);
                        return (
                          <div key={goal.label}>
                            <div className="mb-2 flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-700">{goal.label}</span>
                              <span className="text-slate-500">{goal.value} / {goal.target} {goal.unit}</span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                              <div className="h-full rounded-full bg-slate-950 transition-all" style={{ width: `${progress}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-5 text-white shadow-sm">
                    <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-lg bg-white/10">
                      <BrainIcon className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-semibold">AI 训练洞察</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-300">
                      {sortedLogs.length > 0
                        ? `已分析 ${sortedLogs.length} 条训练记录，查看本周的恢复与训练建议。`
                        : '完成首次训练记录后，AI 会根据你的目标提供个性化建议。'}
                    </p>
                    <button
                      onClick={() => setActiveView('coach')}
                      className="mt-4 inline-flex h-9 w-full items-center justify-center rounded-md bg-white px-3 text-sm font-medium text-slate-950 transition hover:bg-slate-100"
                    >
                      打开 AI 私教
                    </button>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-slate-950">最近活动</h3>
                      <span className="text-xs text-slate-400">最多 5 条</span>
                    </div>
                    {sortedLogs.length === 0 ? (
                      <p className="rounded-lg bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">暂无活动</p>
                    ) : (
                      <div className="space-y-3">
                        {sortedLogs.slice(0, 5).map(log => (
                          <div key={log.id} className="flex items-center gap-3">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600">
                              <DumbbellIcon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-slate-800">{log.title}</p>
                              <p className="mt-0.5 text-[11px] text-slate-400">{log.duration} 分钟 · {log.calories} kcal</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </aside>
              )}
            </div>
        </div>
      </main>

      <div className="relative z-40 h-[88px] w-full shrink-0 border-t border-slate-200 bg-white pb-[20px] lg:hidden">
        <div className="max-w-md mx-auto w-full h-full flex justify-around items-center px-2">
            <button onClick={() => setActiveView('dashboard')} className={`flex flex-col items-center gap-1 p-2 w-16 ${activeView === 'dashboard' ? 'text-slate-950' : 'text-slate-400'}`}>
                <HomeIcon className="w-6 h-6" />
                <span className="text-[10px] font-bold">首页</span>
            </button>
            <button onClick={() => setActiveView('exercises')} className={`flex flex-col items-center gap-1 p-2 w-16 ${activeView === 'exercises' ? 'text-slate-950' : 'text-slate-400'}`}>
                <DumbbellIcon className="w-6 h-6" />
                <span className="text-[10px] font-bold">动作</span>
            </button>
            <div className="relative -top-5">
              <button 
                  onClick={() => setIsLoggerOpen(true)}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-950 text-white shadow-lg transition-all hover:bg-slate-800 active:scale-95"
                  aria-label="记录训练"
              >
                  <PlusIcon className="w-7 h-7" />
              </button>
            </div>
            <button onClick={() => openReview()} className={`flex flex-col items-center gap-1 p-2 w-16 ${activeView === 'report' ? 'text-slate-950' : 'text-slate-400'}`}>
                <AnalysisIcon className="w-6 h-6" />
                <span className="text-[10px] font-bold">洞察</span>
            </button>
            <button onClick={() => setActiveView('coach')} className={`flex flex-col items-center gap-1 p-2 w-16 ${activeView === 'coach' ? 'text-slate-950' : 'text-slate-400'}`}>
                <BrainIcon className="w-6 h-6" />
                <span className="text-[10px] font-bold">私教</span>
            </button>
        </div>
      </div>

      {isLoggerOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 backdrop-blur-sm animate-fade-in lg:items-center lg:p-6">
           <div className="w-full max-w-lg animate-slide-up">
            <Suspense fallback={<div className="mx-auto flex h-[40vh] w-full max-w-lg items-center justify-center overflow-hidden rounded-t-xl border border-slate-200 bg-white shadow-2xl lg:rounded-xl"><InlineLoader label="正在载入记录器..." compact /></div>}>
              <WorkoutLogger 
                onAddLog={handleAddLog} 
                onClose={() => setIsLoggerOpen(false)}
                userWeight={profile.weight}
              />
            </Suspense>
          </div>
        </div>
      )}

      {isProfileOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="profile-dialog-title">
            <div className="mb-6 flex items-start justify-between">
               <div>
                 <h2 id="profile-dialog-title" className="text-lg font-semibold text-slate-950">个人资料</h2>
                 <p className="mt-1 text-sm text-slate-500">更新你的身体信息与训练目标。</p>
               </div>
               <button onClick={() => setIsProfileOpen(false)} className="rounded-md p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭个人资料"><CloseIcon className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleProfileUpdate} className="space-y-5">
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700">昵称</label>
                <input 
                  value={profile.name} 
                  onChange={e => setProfile({...profile, name: e.target.value})}
                  className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">年龄</label>
                  <input 
                    type="text" 
                    inputMode="numeric"
                    value={profile.age || ''} 
                    onChange={e=>handleNumericInput(e.target.value, 'age')} 
                    className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">体重 (kg)</label>
                  <input 
                    type="text" 
                    inputMode="numeric"
                    value={profile.weight || ''} 
                    onChange={e=>handleNumericInput(e.target.value, 'weight')} 
                    className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                  />
                </div>
              </div>
              <div>
                 <label className="mb-2 block text-sm font-medium text-slate-700">健身目标</label>
                 <select value={profile.goal} onChange={e=>setProfile({...profile, goal:e.target.value as any})} className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200">
                   {Object.values(GoalType).map(g => <option key={g} value={g}>{g}</option>)}
                 </select>
              </div>
              
              <button type="submit" className="inline-flex h-10 w-full items-center justify-center rounded-md bg-slate-950 px-4 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800">保存设置</button>
              
              <div className="border-t border-slate-200 pt-4">
                <button 
                  type="button"
                  onClick={handleLogout}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-red-200 bg-white text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
                >
                  <LogOutIcon className="w-4 h-4" />
                  退出登录
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isEntryTransitionActive && (
        <div className="matrix-entry-overlay">
          <div className="matrix-entry-wash" />
          <div className="matrix-entry-core" />
          <div className="matrix-entry-scanline" />
          <div className="matrix-entry-grid" />
          <div className="matrix-entry-glyphs">
            {matrixColumns.map(column => (
              <span
                key={`${column.left}-${column.delay}`}
                className="matrix-entry-column"
                style={{
                  left: column.left,
                  animationDelay: column.delay,
                  animationDuration: column.duration,
                }}
              >
                {column.content}
              </span>
            ))}
          </div>
          <div className="matrix-entry-copy">
            <span>ACCESS GRANTED</span>
            <span className="matrix-entry-copy-sub">Routing consciousness to FitGenius...</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
