"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from 'react';
export type RewardAchievement = { id: number; title: string; state?: string; image_id?: string | null; rarity?: string; category?: string; owners?: number };
export type AchievementOptions = { rows: RewardAchievement[]; selected: RewardAchievement[]; page: number; pages: number; total: number; frameRevision: number };
export function FrameAchievementsPicker({ frameId, value, onChange, initial }: {
    frameId?: number; value: number[]; onChange: (ids: number[]) => void; initial?: AchievementOptions;
}) {
    const [query, setQuery] = useState(''), [page, setPage] = useState(1), [data, setData] = useState<AchievementOptions | null>(initial ?? null);
    const [known, setKnown] = useState<Record<number, RewardAchievement>>(() => Object.fromEntries((initial?.selected ?? []).map(a => [a.id, a])));
    const [error, setError] = useState(''), [busy, setBusy] = useState(false);
    useEffect(() => {
        const abort = new AbortController(); const timer = setTimeout(async () => {
            setBusy(true);
            try {
                const params = new URLSearchParams({ q: query, page: String(page) });
                if (frameId) params.set('id', String(frameId));
                const r = await fetch('/api/admin/cosmetics/frame-achievements?' + params, { signal: abort.signal });
                if (!r.ok) throw Error('Не удалось загрузить достижения');
                const result: AchievementOptions = await r.json();
                if (abort.signal.aborted) return;
                setData(result); setKnown(old => ({...old,...Object.fromEntries([...result.rows,...result.selected].map(a => [a.id,a]))}));
                setError('');
            } catch (e) { if (!abort.signal.aborted) setError((e as Error).message); }
            finally { if (!abort.signal.aborted) setBusy(false); }
        },250); return () => { clearTimeout(timer); abort.abort(); };
    },[frameId, query, page]);
    return <div className="reward-achievement-picker">
        <label>Поиск достижений<input type="search" maxLength={120} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }}/></label>
        <div className="reward-picker-list" aria-busy={busy}>{data?.rows.map(a => <label className="reward-picker-row" key={a.id}>
            <input type="checkbox" checked={value.includes(a.id)} disabled={!value.includes(a.id) && (value.length >= 20 || a.state === 'ARCHIVED')} onChange={() => onChange(value.includes(a.id) ? value.filter(id => id !== a.id) : [...value,a.id])}/>
            {a.image_id ? <img className="reward-achievement-image" src={'/media/rewards/' + a.image_id + '.webp'} alt=""/> : <span className="reward-achievement-symbol" aria-hidden="true">♧</span>}
            <span><strong>{a.title}</strong><small>{a.state === 'DRAFT' ? 'Черновик · выдача после публикации' : a.state === 'ARCHIVED' ? 'Архив' : 'Получили: ' + (a.owners ?? '—')}{a.rarity ? ' · '+a.rarity : ''}</small></span>
        </label>)}{data && !data.rows.length && <p>Достижения не найдены.</p>}</div>
        {(data?.pages ?? 1) > 1 && <nav className="reward-pagination" aria-label="Страницы достижений"><button type="button" disabled={busy || page <= 1} onClick={() => setPage(p => p-1)}>Назад</button><span>{page} / {data?.pages ?? 1}</span><button type="button" disabled={busy || page >= (data?.pages ?? 1)} onClick={() => setPage(p => p+1)}>Далее</button></nav>}
        <section className="reward-selected" aria-label="Выбранные достижения"><strong>Выбрано: {value.length} / 20</strong><ul>{value.map(id => <li key={id}><span>{known[id]?.title || 'Достижение #' + id}</span><button type="button" aria-label={'Убрать достижение ' + (known[id]?.title || id)} onClick={() => onChange(value.filter(v => v !== id))}>×</button></li>)}</ul></section>
        <p className="reward-hint">Рамку получат и прежние обладатели достижения. Явно отозванные источники не восстанавливаются. Снятие связи прекращает будущие выдачи, сохраняя уже полученные награды.</p>
        {error && <p role="alert">{error}</p>}
    </div>;
}
