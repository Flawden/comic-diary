"use client";
import { useState, useEffect } from 'react';
type User = {
    id: number;
    display_name: string;
    email: string;
};
export function UserPicker({ value, onChange, multiple = true }: {
    value: number[];
    onChange: (ids: number[]) => void;
    multiple?: boolean;
}) {
    const [query, setQuery] = useState(''), [users, setUsers] = useState<User[]>([]), [error, setError] = useState('');
    useEffect(() => { const abort = new AbortController(); const timer = setTimeout(async () => { try {
        const r = await fetch('/api/admin/cosmetics/users?q=' + encodeURIComponent(query), { signal: abort.signal });
        if (!r.ok)
            throw Error('Поиск недоступен');
        setUsers(await r.json());
        setError('');
    }
    catch (e) {
        if (!abort.signal.aborted)
            setError((e as Error).message);
    } }, 250); return () => { clearTimeout(timer); abort.abort(); }; }, [query]);
    return <fieldset className="reward-user-picker"><legend>Пользователи{multiple ? ' (можно выбрать нескольких)' : ''}</legend><input aria-label="Поиск пользователей" placeholder="Имя, email или ID" maxLength={120} value={query} onChange={e => setQuery(e.target.value)}/><small>Выбраны: {value.join(', ') || 'никто'}</small><div>{users.map(u => <label key={u.id}><input type={multiple ? 'checkbox' : 'radio'} name="reward-user" checked={value.includes(u.id)} onChange={() => onChange(multiple ? (value.includes(u.id) ? value.filter(id => id !== u.id) : [...value, u.id]) : [u.id])}/>{u.display_name || 'Читатель'} · {u.email} · #{u.id}</label>)}</div>{error && <p role="alert">{error}</p>}</fieldset>;
}
