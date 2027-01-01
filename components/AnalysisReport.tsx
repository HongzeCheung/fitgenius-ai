import { useState } from 'react';
import type { WorkoutLog, WorkoutPlan } from '../types';
import { history, parseMove, proposals, volume, weekday, recommend } from '../training/engine';
import type { Candidate, Change, Review } from '../training/engine';
import '../training/training.css';

type Props = {
  historical?: boolean;
  logs: WorkoutLog[];
  plan: WorkoutPlan | null;
  review?: (id: string, candidates: Candidate[]) => Promise<Review>;
  apply: (changes: Change[]) => Promise<void>;
  back: () => void;
};
export function AnalysisReport({ logs, plan, review, apply, back, historical }: Props) {
  const log = logs[0];
  const [ai, setAI] = useState<Review | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, select] = useState<number[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  if (!log)
    return (
      <div className="fg">
        <article>
          完成第一次训练后，即可在这里查看复盘。<button onClick={back}>去训练 →</button>
        </article>
      </div>
    );
  const options = plan && !historical ? proposals(plan, log) : [];
  const prev = logs[1];
  const diff = prev ? Math.round((volume(log) - volume(prev)) * 100) / 100 : 0;
  const rows = log.exercises.reduce((n, e) => n + e.sets.length, 0);
  const chart = logs.slice(0, 7).reverse();
  const max = Math.max(1, ...chart.map(volume));
  async function ask() {
    if (!review || !log) return;
    setLoading(true);
    setError('');
    select([]);
    try {
      setAI(
        await review(
          log.id,
          options.map(({ name, target }) => ({ name, target })),
        ),
      );
    } catch {
      setError('AI 暂时不可用。以下统计和建议仍按已保存的训练记录计算。');
    } finally {
      setLoading(false);
    }
  }
  async function confirm() {
    setLoading(true);
    setError('');
    const edits = options.filter((_, i) => selected.includes(i));
    try {
      await apply(edits.map(({ day, slot, before, after }) => ({ day, slot, before, after })));
      setSaved(edits.map((x) => x.after));
    } catch {
      setError('计划未能更新，请检查网络或刷新后核对最新计划。');
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="fg fg-review">
      <div className="fg-row">
        <button onClick={back}>← 返回训练</button>
        <small>
          {new Date(log.date).toLocaleDateString('zh-CN')} · {log.planDay || weekday(new Date(log.date))}
        </small>
      </div>
      <article>
        <h3>{log.title} · 训练复盘</h3>
        <div className="fg-stats">
          <div>
            <small>训练时长</small>
            <strong>
              {log.duration} <span>分</span>
            </strong>
          </div>
          <div>
            <small>完成组数</small>
            <strong>
              {rows} <span>组</span>
            </strong>
          </div>
          <div>
            <small>负重容量</small>
            <strong>
              {volume(log).toLocaleString()} <span>kg</span>
            </strong>
          </div>
        </div>
        <div className="fg-chart" aria-label="最近训练负重容量">
          {chart.map((l, i) => (
            <div key={i} title={volume(l) + ' kg'}>
              <span style={{ height: Math.max(2, (volume(l) / max) * 57) }} />
              <small>
                {new Date(l.date).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}
              </small>
            </div>
          ))}
        </div>
        <p>
          {prev
            ? '比上一条记录' +
              (diff === 0 ? '持平' : (diff > 0 ? '多 ' : '少 ') + Math.abs(diff).toLocaleString() + ' kg') +
              '。'
            : '首次记录。'}
          负重容量按重量 × 次数累加，不含自重和计时。
        </p>
        {log.exercises.map((e, i) => {
          const timed = e.type === 'cardio';
          const last = history(logs.slice(1), { ...parseMove(e.name), name: e.name, timed });
          const prescribed = plan?.schedule
            .find((d) => d.day === log.planDay)
            ?.exercises.map(parseMove)
            .find((m) => m.name === e.name);
          const tip =
            prescribed && !historical && !options.some((x) => x.name === e.name)
              ? recommend(prescribed, e.sets).tip
              : '';
          const fmt = (sets: typeof last) =>
            sets
              .map((s) => (timed ? Math.round((s.duration || 0) * 60) + '秒' : s.weight + '×' + s.reps))
              .join(' / ');
          return (
            <div className="fg-detail" key={i}>
              <b>{e.name}</b>
              <div>本次　{fmt(e.sets)}</div>
              <small>上次　{fmt(last) || '暂无可比记录'}</small>
              {tip && <p>{tip}</p>}
            </div>
          );
        })}
      </article>
      <article>
        <div className="fg-row">
          <h3>{ai ? 'AI 教练复盘' : '下次训练建议'}</h3>
          <small>{ai ? 'Gemini' : '本地计算'}</small>
        </div>
        {ai ? (
          <p>{ai.summary}</p>
        ) : review && !saved.length ? (
          <>
            <p>
              仅在点击后将本次及此前最多 7 条训练的日期、时长、动作、组次、负重及候选目标发送给 Gemini。
            </p>
            <button className="fg-outline" disabled={loading} onClick={ask}>
              {loading ? '处理中…' : '生成 AI 复盘与调整建议'}
            </button>
          </>
        ) : (
          !review && <p>演示使用本地规则，可试选建议并查看下次目标。未调用云端 AI。</p>
        )}
        {error && <p role="alert">{error}</p>}
        {saved.length ? (
          <div role="status">
            <h3>已更新下次训练目标</h3>
            {saved.map((x, i) => (
              <p key={i}>{x}</p>
            ))}
            <button className="fg-primary" onClick={back}>
              查看计划
            </button>
          </div>
        ) : (
          <>
            {!options.length && (
              <p>
                {historical
                  ? '这是历史记录。请从最近一次训练调整计划。'
                  : !plan
                    ? '尚未保存计划，可在首页展开「查看动作与目标」保存计划。'
                    : '暂无需要调整的匹配动作，保持原计划。'}
              </p>
            )}
            {options.map((x, i) => {
              const decision = ai?.decisions.find((d) => d.index === i);
              const hold = !!ai && decision?.choice !== 'suggest';
              return (
                <label key={i} className="fg-change">
                  <input
                    type="checkbox"
                    checked={selected.includes(i)}
                    disabled={loading || hold}
                    onChange={(e) =>
                      select(e.target.checked ? [...selected, i] : selected.filter((n) => n !== i))
                    }
                  />
                  <div>
                    <b>
                      {plan?.schedule[x.day]?.day} · {x.name}
                    </b>
                    <small>原计划　{x.before}</small>
                    <strong>{hold ? '保留原计划' : '下次　' + x.target}</strong>
                    <p>{decision?.reason || x.tip}</p>
                  </div>
                </label>
              );
            })}
            {!!options.length && (
              <button className="fg-primary" disabled={loading || !selected.length} onClick={confirm}>
                确认调整计划{selected.length ? '（' + selected.length + '）' : ''}
              </button>
            )}
          </>
        )}
      </article>
    </section>
  );
}
