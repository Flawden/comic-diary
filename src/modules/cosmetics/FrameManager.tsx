"use client";
import { rewardDateTime } from './display-date';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { UserAvatar } from '@/shared/components/UserAvatar';
import type { PublicAppearance } from '@/modules/appearance/policy';
import { eventLabels } from './policy';
import { rewardRequest } from './client';
import { FrameEditor, PersonalGrantDialog, FrameAchievementsDialog, FrameStateDialog, type AdminFrame } from './FrameDialogs';
import type { AchievementOptions } from './FrameAchievementsPicker';
export type FrameAdminData = {
    page: number; total: number; pages: number; frames: AdminFrame[];
    sources: { id: string; user_id: number; frame_id: number; display_name: string; kind: string; source_key: string; revoked_at: string | null }[];
    events: { id: string; frame_id: number; action: string; target_user_id: number | null; reason: string; created_at: string }[];
};
type Modal = { type: 'edit'; frame: AdminFrame | null } | { type: 'users'; frame: AdminFrame } | { type: 'achievements'; frame: AdminFrame; initial: AchievementOptions } | { type: 'public' | 'archive'; frame: AdminFrame };
const labels = { DRAFT: 'Черновик', PUBLISHED: 'Опубликована', ARCHIVED: 'Архивирована' };
function CardMenu({ frame, disabled, open }: { frame: AdminFrame; disabled: boolean; open: (f: AdminFrame, action: Modal['type']) => void }) {
    const ref = useRef<HTMLDetailsElement>(null);
    function act(action: Modal['type']) { const d = ref.current; if (d) { d.open = false; d.querySelector('summary')?.focus(); } open(frame, action); }
    return <details className="reward-card-menu" ref={ref} onKeyDown={e => { if (e.key === 'Escape' && ref.current?.open) { e.preventDefault(); ref.current.open = false; ref.current.querySelector('summary')?.focus(); } }}>
        <summary aria-label={'Действия: ' + frame.title}>⋯</summary><div className="reward-menu-items">
            <button type="button" disabled={disabled || frame.state !== 'PUBLISHED' || frame.public_enabled} onClick={() => act('users')}>Выдать пользователям</button>
            <button type="button" disabled={disabled || frame.state !== 'PUBLISHED' || frame.public_enabled} onClick={() => act('achievements')}>Связать с достижениями</button>
            <button type="button" disabled={disabled || frame.state !== 'PUBLISHED'} onClick={() => act('public')}>Доступно всем{frame.public_enabled ? ' ✓' : ''}</button>
            <button type="button" disabled={disabled} onClick={() => act('edit')}>Редактировать</button>
            <button type="button" disabled={disabled || frame.state === 'ARCHIVED'} onClick={() => act('archive')}>Архивировать</button>
        </div>
    </details>;
}
export function FrameManager({ initial, appearance, name = 'Читатель' }: { initial: FrameAdminData; appearance?: PublicAppearance; name?: string }) {
    const [data, setData] = useState(initial), [search, setSearch] = useState(''), [state, setState] = useState('');
    const [modal, setModal] = useState<Modal | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
    async function reload(page = data.page) { setData(await rewardRequest('/api/admin/cosmetics/frames?' + new URLSearchParams({ q: search, state, page: String(page) }))); }
    async function open(frame: AdminFrame, action: Modal['type']) {
        if (busy) return; setBusy(true); setError(''); setMessage('');
        try {
            const fresh: AdminFrame = await rewardRequest('/api/admin/cosmetics/frames?id=' + frame.id);
            if ((action === 'users' || action === 'achievements') && (fresh.public_enabled || fresh.state !== 'PUBLISHED')) throw Error('Настройки выдачи недоступны: проверьте статус и общую доступность рамки.');
            if (action === 'achievements') {
                const initial: AchievementOptions = await rewardRequest('/api/admin/cosmetics/frame-achievements?id=' + fresh.id);
                if (initial.frameRevision !== fresh.revision) throw Error('Запись изменилась. Откройте карточку заново.');
                setModal({ type: action, frame: fresh, initial });
            } else if (action === 'edit') setModal({ type: action, frame: fresh });
            else if (action === 'users') setModal({ type: action, frame: fresh });
            else setModal({ type: action, frame: fresh });
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    }
    async function saved() { await reload(1); setModal(null); setMessage('Изменения сохранены.'); }
    return <div className="cosmetic-page rewards-showcase">
        <header className="reward-page-header"><div><p className="design-eyebrow">Косметические награды</p><h1>Рамки аватаров</h1><p>Особенные детали для читательских профилей.</p></div><button type="button" className="reward-primary" disabled={busy} onClick={() => { setMessage(''); setModal({ type: 'edit', frame: null }); }}>＋ Добавить рамку</button></header>
        <form className="reward-catalog-filters" onSubmit={async e => { e.preventDefault(); if (busy) return; setBusy(true); setError(''); try { await reload(1); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>
            <label>Поиск рамок<input type="search" placeholder="Поиск по названию или описанию" value={search} maxLength={120} onChange={e => setSearch(e.target.value)}/></label>
            <label>Статус<select value={state} onChange={e => setState(e.target.value)}><option value="">Все статусы</option>{Object.entries(labels).map(([v,t]) => <option value={v} key={v}>{t}</option>)}</select></label><button disabled={busy}>Найти</button>
        </form>
        {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
        <p className="reward-result-count" aria-live="polite">Рамок: {data.total}</p>
        <div className="reward-grid reward-showcase-grid" aria-busy={busy}>{data.frames.map(f => <article key={f.id} className={'reader-panel reward-frame-card' + (f.state === 'ARCHIVED' ? ' reward-frame-card--archived' : '')}>
            <CardMenu frame={f} disabled={busy} open={(frame, action) => void open(frame, action)}/>
            <div className="reward-card-art"><UserAvatar name={name} size={124} appearance={{ avatarUrl: appearance?.avatarUrl ?? null, frameUrl: f.image_url }}/></div>
            <div className="reward-card-copy"><h2>{f.title}</h2><p className="reward-frame-description">{f.description}</p><p><span className={'reward-status reward-status--' + f.state.toLowerCase()}>{labels[f.state]}</span></p><p className="reward-owner-count">Владельцев: <strong>{f.owners}</strong></p>
                <ul className="reward-methods" aria-label="Способы получения"><li>{f.public_enabled ? 'Доступно всем' : 'Персональная выдача'}</li>{f.rewards.length > 0 && <li>Достижений: {f.rewards.length}</li>}{f.legacy_key && <li>Бета-тестирование</li>}</ul>
                {f.public_enabled && <small className="reward-hint">Персональные настройки и связи сохранены. Чтобы изменить их, выключите общую доступность.</small>}
            </div><footer className="reward-card-footer">{f.state === 'DRAFT' && <button type="button" disabled={busy} onClick={() => void open(f,'edit')}>Подготовить публикацию</button>}<Link href={'/admin/frames/' + f.id}>История выдач →</Link></footer>
        </article>)}</div>
        {!data.frames.length && <section className="reader-panel reward-empty"><h2>Рамки не найдены</h2><p>Измените запрос или создайте новую рамку.</p></section>}
        {data.pages > 1 && <nav className="reward-pagination" aria-label="Страницы каталога рамок"><button type="button" disabled={busy || data.page <= 1} onClick={() => void reload(data.page-1).catch(e => setError(e.message))}>Назад</button><span>{data.page} / {data.pages}</span><button type="button" disabled={busy || data.page >= data.pages} onClick={() => void reload(data.page+1).catch(e => setError(e.message))}>Далее</button></nav>}
        <details className="reader-panel reward-history"><summary>Журнал изменений · последние 150</summary><ol>{data.events.map(e => <li key={e.id}>{rewardDateTime(e.created_at)} · рамка #{e.frame_id} · {eventLabels[e.action] ?? e.action} · пользователь {e.target_user_id ?? '—'} · {e.reason}</li>)}</ol></details>
        {modal?.type === 'edit' && <FrameEditor frame={modal.frame} appearance={appearance} name={name} onClose={() => setModal(null)} onSaved={saved}/>}
        {modal?.type === 'users' && <PersonalGrantDialog frame={modal.frame} onClose={() => setModal(null)} onSaved={saved}/>}
        {modal?.type === 'achievements' && <FrameAchievementsDialog frame={modal.frame} initial={modal.initial} onClose={() => setModal(null)} onSaved={saved}/>}
        {(modal?.type === 'public' || modal?.type === 'archive') && <FrameStateDialog frame={modal.frame} action={modal.type} onClose={() => setModal(null)} onSaved={saved}/>}
    </div>;
}
