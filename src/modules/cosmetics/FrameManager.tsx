"use client";
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { sourceLabels, eventLabels } from './policy';
import { UserAvatar } from '@/shared/components/UserAvatar';
import { UserPicker } from './UserPicker';
import { rewardRequest, uploadImage } from './client';
import type { Frame } from './policy';
type Source = {
    id: string;
    user_id: number;
    frame_id: number;
    display_name: string;
    kind: string;
    source_key: string;
    revoked_at: string | null;
};
type Event = {
    id: string;
    frame_id: number;
    action: string;
    target_user_id: number | null;
    reason: string;
    created_at: string;
};
export type FrameAdminData = {
    page: number;
    total: number;
    pages: number;
    frames: Frame[];
    sources: Source[];
    events: Event[];
};
const labels = { DRAFT: 'Черновик', PUBLISHED: 'Опубликована', ARCHIVED: 'Архивирована' };
export function FrameManager({ initial }: {
    initial: FrameAdminData;
}) {
    const [data, setData] = useState(initial), [search, setSearch] = useState(''), [state, setState] = useState(''), [editing, setEditing] = useState<Frame | null>(null), [title, setTitle] = useState(''), [description, setDescription] = useState(''), [image, setImage] = useState<{
        id: string;
        url: string;
    } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [users, setUsers] = useState<number[]>([]), [grantFrame, setGrantFrame] = useState(''), [reason, setReason] = useState('');
    const request = useRef<string | null>(null), grantRequest = useRef<string | null>(null);
    const endpoint = '/api/admin/cosmetics/frames';
    async function reload(page = data.page) { setData(await rewardRequest(endpoint + '?q=' + encodeURIComponent(search) + '&state=' + state + '&page=' + page)); }
    async function action(body: unknown, after?: () => void) { if (busy)
        return; setBusy(true); setError(''); setMessage(''); try {
        await rewardRequest(endpoint, body);
        after?.();
        await reload();
        setMessage('Изменения сохранены.');
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } }
    function edit(f: Frame | null) { setEditing(f); setTitle(f?.title ?? ''); setDescription(f?.description ?? ''); setImage(f?.media_id && f.image_url ? { id: f.media_id, url: f.image_url } : null); request.current = null; }
    function save(e: FormEvent) { e.preventDefault(); if (!image)
        return; request.current ??= crypto.randomUUID(); void action({ ...editing ? { action: 'save', id: editing.id, revision: editing.revision } : { action: 'create', requestId: request.current }, title, description, mediaId: image.id }, () => edit(null)); }
    return <div className="cosmetic-page"><h1>Каталог рамок</h1><p>Остановленная выдача и архив сохраняют награды. Отзыв конкретного источника — отдельное действие.</p>{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}<form className="reader-panel reward-editor" onSubmit={save}><h2>{editing ? 'Редактирование черновика' : 'Новая рамка'}</h2><fieldset disabled={busy}><label>Название<input required maxLength={80} value={title} onChange={e => { setTitle(e.target.value); request.current = null; }}/></label><label>Описание<textarea maxLength={500} value={description} onChange={e => { setDescription(e.target.value); request.current = null; }}/></label><label>PNG/WebP с прозрачностью, квадрат 64–2048 px, до 5 МиБ<input type="file" accept="image/png,image/webp" onChange={async (e) => { const f = e.target.files?.[0]; if (!f)
        return; setBusy(true); setError(''); try {
        setImage(await uploadImage(f, 'FRAME'));
        request.current = null;
    }
    catch (err) {
        setError((err as Error).message);
    }
    finally {
        setBusy(false);
        e.target.value = '';
    } }}/></label>{image && <UserAvatar name="Предпросмотр" size={144} appearance={{ avatarUrl: null, frameUrl: image.url }}/>}<div className="reward-actions"><button disabled={!image}>Сохранить черновик</button><button type="button" onClick={() => edit(null)}>Новый черновик</button></div></fieldset></form><form className="reward-actions" onSubmit={e => { e.preventDefault(); setError(''); void reload(1).catch(e => setError(e.message)); }}><label>Поиск<input maxLength={120} value={search} onChange={e => setSearch(e.target.value)}/></label><label>Состояние<select aria-label="Состояние" value={state} onChange={e => setState(e.target.value)}><option value="">Все</option>{Object.entries(labels).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label><button>Найти</button></form><p>Рамок: {data.total}</p><nav className="reward-actions" aria-label="Страницы каталога рамок"><button disabled={busy || data.page <= 1} onClick={() => void reload(data.page - 1).catch(e => setError(e.message))}>Назад</button><span>{data.page} / {data.pages}</span><button disabled={busy || data.page >= data.pages} onClick={() => void reload(data.page + 1).catch(e => setError(e.message))}>Далее</button></nav><div className="reward-grid">{data.frames.map(f => <article key={f.id} className="reader-panel"><UserAvatar name="Предпросмотр" size={112} appearance={{ avatarUrl: null, frameUrl: f.image_url }}/><h2>{f.title}</h2><p>{f.description}</p><p>{labels[f.state]} · Владельцев: {f.owners}</p><div className="reward-actions">{f.state === 'DRAFT' && <><button onClick={() => edit(f)}>Редактировать</button><button disabled={busy} onClick={() => void action({ action: 'publish', id: f.id, revision: f.revision })}>Опубликовать</button></>}{f.state === 'PUBLISHED' && <><button disabled={busy} onClick={() => void action({ action: 'public', id: f.id, revision: f.revision, enabled: !f.public_enabled })}>{f.public_enabled ? 'Остановить общедоступную выдачу' : 'Выдавать всем'}</button><button disabled={busy} onClick={() => { if (confirm('Архивировать рамку? Полученные награды сохранятся.'))
        void action({ action: 'archive', id: f.id, revision: f.revision }); }}>Архивировать</button></>}</div><Link href={'/admin/frames/' + f.id}>История и все выдачи →</Link><details><summary>Источники владения (последние 300 по каталогу)</summary>{data.sources.filter(s => s.frame_id === f.id).map(s => <p key={s.id}>{s.display_name || 'Читатель'} #{s.user_id} · {sourceLabels[s.kind] ?? s.kind} · {s.revoked_at ? 'Отозвана' : 'Действует'} <button disabled={busy} onClick={() => { const reason = prompt('Причина ' + (s.revoked_at ? 'восстановления' : 'отзыва') + ' этого источника'); if (reason)
        void action({ action: s.revoked_at ? 'restore' : 'revoke', id: f.id, sourceId: Number(s.id), reason }); }}>{s.revoked_at ? 'Восстановить источник' : 'Отозвать источник'}</button></p>)}{(f.public_enabled || data.sources.some(s => s.frame_id === f.id && s.kind === 'PUBLIC' && !s.revoked_at)) && <button disabled={busy} onClick={() => { const reason = prompt('Явный отзыв всех общедоступных выдач. Укажите причину'); if (reason)
        void action({ action: 'recall-public', id: f.id, reason }); }}>Отозвать общедоступные выдачи</button>}</details></article>)}</div><form className="reader-panel" onSubmit={e => { e.preventDefault(); grantRequest.current ??= crypto.randomUUID(); void action({ action: 'grant', id: Number(grantFrame), userIds: users, requestId: grantRequest.current, reason }, () => { grantRequest.current = null; }); }}><h2>Персональная выдача</h2><fieldset disabled={busy}><label>Рамка<select aria-label="Рамка" required value={grantFrame} onChange={e => { setGrantFrame(e.target.value); grantRequest.current = null; }}><option value="">Выберите</option>{data.frames.filter(f => f.state === 'PUBLISHED').map(f => <option key={f.id} value={f.id}>{f.title}</option>)}</select></label><UserPicker value={users} onChange={ids => { setUsers(ids); grantRequest.current = null; }}/><label>Причина<input required maxLength={240} value={reason} onChange={e => setReason(e.target.value)}/></label><button disabled={!users.length}>Выдать выбранным пользователям</button></fieldset></form><details className="reader-panel"><summary>Журнал · последние 150</summary><ol>{data.events.map(e => <li key={e.id}>{new Date(e.created_at).toLocaleString('ru-RU')} · рамка #{e.frame_id} · {eventLabels[e.action] ?? e.action} · пользователь {e.target_user_id ?? '—'} · {e.reason}</li>)}</ol></details></div>;
}
