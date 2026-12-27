"use client";
import { useEffect, useId, useState } from 'react';
import { UserAvatar } from '@/shared/components/UserAvatar';
export type RewardUser = { id: number; display_name: string; email: string; avatarUrl: string | null; owned: boolean; manual_owned: boolean };
type Page = { users: RewardUser[]; selected: RewardUser[]; page: number; pages: number; total: number };
export function UserPicker({ value, onChange, multiple = true, frameId, disabled = false }: {
    value: number[]; onChange: (ids: number[]) => void; multiple?: boolean; frameId?: number; disabled?: boolean;
}) {
    const group = useId();
    const [query, setQuery] = useState(''), [page, setPage] = useState(1);
    const [data, setData] = useState<Page>({ users: [], selected: [], page: 1, pages: 1, total: 0 });
    const [known, setKnown] = useState<Record<number, RewardUser>>({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const selected = value.join(',');
    useEffect(() => {
        const abort = new AbortController();
        const timer = setTimeout(async () => {
            setBusy(true);
            try {
                const params = new URLSearchParams({ q: query, page: String(page), selected });
                if (frameId) params.set('frameId', String(frameId));
                const r = await fetch('/api/admin/cosmetics/users?' + params, { signal: abort.signal });
                if (!r.ok) throw Error('Поиск пользователей недоступен');
                const result: Page = await r.json();
                if (abort.signal.aborted) return;
                setData(result); setError('');
                setKnown(old => ({ ...old, ...Object.fromEntries([...result.users, ...result.selected].map(u => [u.id, u])) }));
            } catch (e) { if (!abort.signal.aborted) setError((e as Error).message); }
            finally { if (!abort.signal.aborted) setBusy(false); }
        }, 250);
        return () => { clearTimeout(timer); abort.abort(); };
    }, [query, page, frameId, selected]);
    function toggle(id: number) { onChange(multiple ? value.includes(id) ? value.filter(v => v !== id) : [...value, id] : [id]); }
    return <fieldset className="reward-user-picker" disabled={disabled}>
        <legend>Пользователи{multiple ? ' · множественный выбор' : ''}</legend>
        <label>Поиск пользователей<input type="search" placeholder="Имя, email или ID" maxLength={120} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }}/></label>
        <div className="reward-picker-list" aria-busy={busy}>
            {data.users.map(u => <label className="reward-picker-row" key={u.id}>
                <input type={multiple ? 'checkbox' : 'radio'} name={group} checked={value.includes(u.id)} onChange={() => toggle(u.id)} disabled={!value.includes(u.id) && value.length >= 200}/>
                <UserAvatar name={u.display_name || 'Читатель'} size={42} appearance={{ avatarUrl: u.avatarUrl, frameUrl: null }}/>
                <span><strong>{u.display_name || 'Читатель'}</strong><small>#{u.id} · {u.email}</small>{u.owned && <small className="reward-owner-label">Уже владеет{u.manual_owned ? ' · есть персональное право' : ' · другой источник'}</small>}</span>
            </label>)}
            {!busy && !data.users.length && <p>Пользователи не найдены.</p>}
        </div>
        {data.pages > 1 && <nav className="reward-pagination" aria-label="Страницы пользователей"><button type="button" disabled={busy || page <= 1} onClick={() => setPage(p => p - 1)}>Назад</button><span>{page} / {data.pages}</span><button type="button" disabled={busy || page >= data.pages} onClick={() => setPage(p => p + 1)}>Далее</button></nav>}
        <section className="reward-selected" aria-label="Выбранные пользователи"><strong>Выбрано: {value.length} / 200</strong><ul>{value.map(id => <li key={id}><span>{known[id]?.display_name || 'Пользователь #' + id}</span><button type="button" aria-label={'Убрать пользователя ' + (known[id]?.display_name || id)} onClick={() => onChange(value.filter(v => v !== id))}>×</button></li>)}</ul>{value.length === 0 && <small>Выбор сохранится при поиске и переходе между страницами.</small>}</section>
        {error && <p role="alert">{error}</p>}
    </fieldset>;
}
