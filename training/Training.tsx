import { useEffect, useRef, useState } from 'react';
import type { DailyPlan, WorkoutLog, WorkoutPlan } from '../types';
import {
  begin,
  dayIndex,
  fallback,
  finish,
  isRest,
  label,
  parseMove,
  recommend,
  sameDay,
  valid,
  weekday,
  volume,
} from './engine';
import type { Draft, Row } from './engine';
import './training.css';

const clock = (sec: number) =>
  [Math.floor(sec / 60), sec % 60].map((n) => String(n).padStart(2, '0')).join(':');
const count = (draft: Draft) => draft.items.flatMap((m) => m.rows).filter((r) => r.done).length;
function stored(key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) || 'null');
    return d?.items?.length && d.id && Number.isFinite(d.start) ? d : null;
  } catch {
    return null;
  }
}

function Weights() {
  return (
    <svg className="fg-art" viewBox="0 0 256 176" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="steel" x2="0" y2="1">
          <stop stopColor="#4fa79f" />
          <stop offset=".35" stopColor="#defcf6" />
          <stop offset="1" stopColor="#44848c" />
        </linearGradient>
        <linearGradient id="plate" x1="0" y1="0" x2=".8" y2="1">
          <stop stopColor="#c6ffda" />
          <stop offset=".45" stopColor="#68e6b6" />
          <stop offset="1" stopColor="#149a8a" />
        </linearGradient>
      </defs>
      {[40, 58, 76, 94, 112].map((r) => (
        <circle
          key={r}
          cx="134"
          cy="90"
          r={r}
          stroke="#93f7e7"
          opacity=".13"
          strokeDasharray={r === 94 ? '3 6' : undefined}
        />
      ))}
      <g transform="rotate(-29 130 88)">
        <rect x="15" y="80" width="224" height="16" rx="5" fill="url(#steel)" />
        {Array.from({ length: 13 }, (_, i) => (
          <path key={i} d={'M' + (96 + i * 5) + ' 81l-5 14'} stroke="#194054" opacity=".5" />
        ))}
        {[0, 1].map((k) => (
          <g key={k} transform={k ? 'translate(254) scale(-1 1)' : undefined}>
            {[0, 1, 2].map((i) => (
              <g key={i} transform={'translate(' + (29 + i * 19) + ' 88)'}>
                <rect x="5" y={-24 - i * 13 + 4} width="22" height={48 + i * 26} rx="7" fill="#0d685e" />
                <rect
                  y={-24 - i * 13}
                  width="22"
                  height={48 + i * 26}
                  rx="7"
                  fill="url(#plate)"
                  stroke="#143d4b"
                  strokeWidth="2"
                />
                <path
                  d={'M5 ' + (-19 - i * 13) + 'v' + (29 + i * 17)}
                  stroke="white"
                  opacity=".48"
                  strokeWidth="2"
                />
              </g>
            ))}
          </g>
        ))}
      </g>
    </svg>
  );
}

type Props = {
  plan: WorkoutPlan | null;
  logs: WorkoutLog[];
  owner: string;
  adopt?: (day: DailyPlan) => Promise<void>;
  save: (log: WorkoutLog) => Promise<void>;
  onReview: (id?: string) => void;
};
export function Training({ plan, logs, owner, save, onReview, adopt }: Props) {
  const key = 'fg:guided:v1:' + owner;
  const [draft, setDraft] = useState<Draft | null>(() => stored(key));
  const [open, setOpen] = useState(false);
  const [warning, setWarning] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [planError, setPlanError] = useState(false);
  const [choice, choose] = useState<number | null>(null);
  const days = plan?.schedule.length ? plan.schedule : [fallback(logs)];
  const selected = choice ?? (plan ? dayIndex(plan, weekday()) : 0);
  const day = days[selected] || days[0]!;
  const rest = isRest(day);
  const moves = day.exercises.map(parseMove);
  const completed = logs.some(
    (l) => l.planDay === day.day && new Date(l.date).toDateString() === new Date().toDateString(),
  );
  useEffect(() => {
    try {
      if (draft) localStorage.setItem(key, JSON.stringify(draft));
      else localStorage.removeItem(key);
      setWarning(false);
    } catch {
      setWarning(true);
    }
  }, [key, draft]);
  function start(d: DailyPlan) {
    if (!draft) setDraft(begin(d, logs));
    setOpen(true);
  }
  const status = draft
    ? '训练进行中'
    : !plan
      ? logs.length
        ? '重复上次训练'
        : '基础模板'
      : sameDay(day.day, weekday())
        ? '今日训练'
        : '计划训练';
  return (
    <section className="fg">
      <div className="fg-hero">
        <Weights />
        <div className="fg-row fg-tag">
          <i />
          {status}
          {!draft && plan && (
            <select aria-label="选择训练日" value={selected} onChange={(e) => choose(+e.target.value)}>
              {days.map((d, i) => (
                <option key={i} value={i}>
                  {d.day} · {d.focus}
                </option>
              ))}
            </select>
          )}
        </div>
        <h2>{draft?.title || day.focus}</h2>
        <p>
          {draft
            ? '已完成 ' + count(draft) + ' 组 · 进度保存在此设备'
            : rest
              ? '今天没有安排动作，可切换至其他训练日。'
              : moves.length +
                ' 个动作　·　' +
                moves.reduce((n, m) => n + m.sets, 0) +
                ' 组　·　约 ' +
                day.duration +
                ' 分钟'}
        </p>
        <div className="fg-row fg-actions">
          {(!rest || draft) && (
            <button className="fg-start" onClick={() => start(day)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M3 1L15 8 3 15z" />
              </svg>
              {draft ? '继续训练' : completed ? '再练一次' : '开始训练'}
            </button>
          )}
          {!!logs.length && <button onClick={() => onReview()}>训练复盘 ↗</button>}
        </div>
      </div>
      {!rest && !draft && (
        <details className="fg-agenda">
          <summary>查看动作与目标</summary>
          {moves.map((m, i) => (
            <div key={i} className="fg-row">
              <b>{m.name}</b>
              <span>{label(m)}</span>
            </div>
          ))}
          {day.notes && <p>{day.notes}</p>}
          {!plan && adopt && (
            <button
              className="fg-outline"
              disabled={adopting}
              onClick={async () => {
                setAdopting(true);
                try {
                  await adopt(day);
                } catch {
                  setPlanError(true);
                } finally {
                  setAdopting(false);
                }
              }}
            >
              {adopting ? '保存中…' : '将这套动作保存为训练计划'}
            </button>
          )}
          {planError && <p role="alert">未能保存，请刷新核对当前计划。</p>}
        </details>
      )}
      {warning && <p role="alert">浏览器无法保存草稿，请勿关闭页面。</p>}
      {draft && open && (
        <Session
          draft={draft}
          update={setDraft}
          close={() => setOpen(false)}
          warning={warning}
          discard={() => {
            setDraft(null);
            setOpen(false);
          }}
          save={async (log) => {
            await save(log);
            try {
              localStorage.removeItem(key);
            } catch {
              /* saved remotely */
            }
            setDraft(null);
            setOpen(false);
            onReview(log.id);
          }}
        />
      )}
    </section>
  );
}

type SessionProps = {
  draft: Draft;
  update: (d: Draft) => void;
  close: () => void;
  discard: () => void;
  warning: boolean;
  save: Props['save'];
};
function Session({ draft, update, close, discard, save, warning }: SessionProps) {
  const [now, tick] = useState(Date.now);
  const [mode, show] = useState<'train' | 'finish' | 'discard'>('train');
  const [saving, busy] = useState(false);
  const [error, fail] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const done = count(draft);
  const total = draft.items.reduce((n, m) => n + m.rows.length, 0);
  const rest = Math.max(0, Math.ceil((draft.until - now) / 1000));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const timer = window.setInterval(() => tick(Date.now()), 300);
    return () => {
      clearInterval(timer);
      el.close();
    };
  }, []);
  function change(i: number, rows: Row[], until = draft.until) {
    fail('');
    update({ ...draft, until, items: draft.items.map((m, k) => (i === k ? { ...m, rows } : m)) });
  }
  const adjust = (seconds: number) =>
    update({ ...draft, until: seconds ? draft.until + seconds * 1000 : 0 });
  async function submit() {
    busy(true);
    fail('');
    try {
      await save(finish(draft));
    } catch {
      fail('保存未确认，进度已保留。请检查网络后重试。');
      busy(false);
    }
  }
  return (
    <dialog
      className="fg fg-dialog"
      aria-label="训练进行中"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <div className="fg-stack">
        <header>
          <div className="fg-row">
            <button disabled={saving} onClick={close}>
              收起
            </button>
            <strong>{draft.title}</strong>
            <button className="fg-primary" disabled={!done || saving} onClick={() => show('finish')}>
              结束训练
            </button>
          </div>
          <div className="fg-row fg-meta">
            <span>
              已完成 {done} / {total} 组
            </span>
            <b>{clock(Math.max(0, Math.floor((now - draft.start) / 1000)))}</b>
          </div>
          <progress value={done} max={total} />
        </header>
        {mode === 'train' ? (
          <div className="fg-list">
            {warning && <p role="alert">草稿存储不可用，请勿关闭页面。</p>}
            {draft.items.map((m, i) => {
              const rec = recommend(m, m.last);
              return (
                <article key={i}>
                  <div className="fg-row">
                    <h3>{m.name}</h3>
                    <small>{label(m)}</small>
                  </div>
                  <div className="fg-tip">
                    {m.tip}
                    {rec.raise && (
                      <button
                        onClick={() =>
                          change(
                            i,
                            m.rows.map((r) =>
                              r.done ? r : { ...r, kg: String(rec.weight), count: String(m.min) },
                            ),
                          )
                        }
                      >
                        填入建议重量
                      </button>
                    )}
                  </div>
                  <div className={'fg-grid' + (m.timed ? ' timed' : '')}>
                    <small>组</small>
                    <small>上次</small>
                    {!m.timed && <small>公斤</small>}
                    <small>{m.timed ? '秒' : '次数'}</small>
                    <small>完成</small>
                    {m.rows.map((r, j) => {
                      const prev = m.last[j];
                      const key = m.name + ' 第' + (j + 1) + '组';
                      const patch = (data: Partial<Row>, until?: number) =>
                        change(
                          i,
                          m.rows.map((s, k) => (j === k ? { ...s, ...data } : s)),
                          until,
                        );
                      return (
                        <div className={'fg-cells' + (r.done ? ' checked' : '')} key={j}>
                          <b>{j + 1}</b>
                          <span>
                            {!prev
                              ? '—'
                              : m.timed
                                ? Math.round((prev.duration || 0) * 60) + '秒'
                                : prev.weight + '×' + prev.reps}
                          </span>
                          {!m.timed && (
                            <input
                              inputMode="decimal"
                              aria-label={key + ' 重量'}
                              disabled={r.done}
                              value={r.kg}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => patch({ kg: e.target.value })}
                            />
                          )}
                          <input
                            inputMode="numeric"
                            aria-label={key + (m.timed ? ' 秒' : ' 次数')}
                            value={r.count}
                            disabled={r.done}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => patch({ count: e.target.value })}
                          />
                          <button
                            aria-label={key + ' 完成'}
                            aria-pressed={r.done}
                            className="fg-check"
                            onClick={() => {
                              if (!valid(r, m.timed)) {
                                fail('请检查输入。重量可为 0，次数或秒数须为正整数。');
                                return;
                              }
                              const time = Date.now();
                              tick(time);
                              patch(
                                { done: !r.done },
                                !r.done && done + 1 < total && m.rest ? time + m.rest * 1000 : 0,
                              );
                            }}
                          >
                            ✓
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="fg-row">
                    <button
                      disabled={m.rows.length >= 40}
                      onClick={() => change(i, [...m.rows, { ...m.rows.at(-1)!, done: false }])}
                    >
                      ＋ 添加一组
                    </button>
                    <small>组间休息 {m.rest} 秒</small>
                  </div>
                </article>
              );
            })}
            <button className="fg-danger" onClick={() => show('discard')}>
              放弃本次训练
            </button>
          </div>
        ) : (
          <div className="fg-list">
            <article>
              <h3>{mode === 'finish' ? '保存本次训练？' : '放弃本次训练？'}</h3>
              <p>
                {mode === 'finish'
                  ? '只保存已完成的 ' + done + ' 组，未打卡的组不会计入训练。'
                  : '所有未保存的组都将被删除。'}
              </p>
              {mode === 'finish' && (
                <p>
                  训练容量 {volume(finish(draft)).toLocaleString()} kg · 约 {finish(draft).duration} 分钟
                </p>
              )}
              <div className="fg-row">
                <button
                  disabled={saving}
                  onClick={() => {
                    show('train');
                    fail('');
                  }}
                >
                  返回训练
                </button>
                <button
                  disabled={saving}
                  className={mode === 'finish' ? 'fg-primary' : 'fg-danger'}
                  onClick={mode === 'finish' ? submit : discard}
                >
                  {saving ? '正在保存…' : mode === 'finish' ? '保存并复盘' : '确认放弃'}
                </button>
              </div>
            </article>
          </div>
        )}
        {error && <div role="alert">{error}</div>}
        {draft.until > 0 && mode === 'train' && (
          <footer className="fg-row">
            <div>
              <small>{rest ? '组间休息' : '休息结束'}</small>
              <strong>{clock(rest)}</strong>
            </div>
            <button disabled={!rest} onClick={() => adjust(-15)}>
              −15s
            </button>
            <button onClick={() => update({ ...draft, until: Math.max(Date.now(), draft.until) + 15000 })}>
              +15s
            </button>
            <button onClick={() => adjust(0)}>{rest ? '跳过' : '知道了'}</button>
          </footer>
        )}
      </div>
    </dialog>
  );
}
