"use client";
import { useState } from 'react';
import Link from 'next/link';
import { UserAvatar } from '@/shared/components/UserAvatar';
import type { Frame } from './policy';
import type { PublicAppearance } from '@/modules/appearance/policy';
import { rewardRequest } from './client';
import { FrameDialog } from './RewardDialog';
type Source = { id: string; frame_id: number; kind: string; achievement_title: string | null; granted_at: string; revoked_at: string | null };
export type CollectionData = { page: number; total: number; pages: number; frames: Frame[]; sources: Source[]; appearance: PublicAppearance & { revision: number } };
const filters = [['all','Все'],['owned','Полученные'],['available','Не полученные']] as const;
function Conditions({ frame }: { frame: Frame }) { return <p className="reward-conditions">{frame.public_enabled ? 'Доступна всем читателям' : frame.rewards.length ? 'За достижение: '+frame.rewards.map(r => r.title).join(', ') : frame.legacy_key ? 'Для участников бета-тестирования' : 'Выдаётся администратором'}</p>; }
export function FrameCollection({ initial, name }: { initial: CollectionData; name: string }) {
    const [data, setData] = useState(initial), [preview, setPreview] = useState<Frame | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [filter, setFilter] = useState('all');
    const [message, setMessage] = useState('');
    async function act(body: unknown) {
        if (busy) return; setBusy(true); setError(''); setMessage('');
        try {
            await rewardRequest('/api/account/frames', body);
            const fresh: CollectionData = await rewardRequest('/api/account/frames?' + new URLSearchParams({ page: String(data.page), availability: filter }));
            setData(fresh); setPreview(null); setMessage('Коллекция обновлена.');
            window.dispatchEvent(new CustomEvent('account-appearance-updated', { detail: fresh.appearance }));
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    }
    async function load(page: number, availability = filter) {
        if (busy) return; setBusy(true); setError('');
        try { const fresh = await rewardRequest('/api/account/frames?' + new URLSearchParams({ page: String(page), availability })); setData(fresh); setFilter(availability); }
        catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    }
    function revoked(frame: Frame) { return data.sources.some(s => s.frame_id === frame.id && s.kind === 'PUBLIC' && s.revoked_at !== null); }
    function obtain(frame: Frame) {
        return frame.owned ? <button type="button" className="reward-primary" disabled={busy || frame.selected} onClick={() => void act({ action: 'select', frameId: frame.id, revision: data.appearance.revision })}>{frame.selected ? 'Установлена' : 'Установить'}</button> : frame.public_enabled && !revoked(frame) ? <button type="button" disabled={busy} onClick={() => void act({ action: 'claim', id: frame.id })}>Получить</button> : <span className="reward-locked-note">{revoked(frame) ? 'Выдача отозвана' : 'Условия ещё не выполнены'}</span>;
    }
    return <div className="cosmetic-page rewards-collection">
        <header className="reward-page-header"><div><p className="design-eyebrow">Личное пространство</p><h1>Коллекция рамок</h1><p>Особенные детали для вашего аватара.</p></div><Link href="/account">В профиль →</Link></header>
        <section className="reader-panel reward-equipped" aria-label="Установленная рамка"><UserAvatar name={name} size={132} appearance={data.appearance}/><div><h2>{data.frames.find(f => f.selected)?.title || (data.appearance.frameUrl ? 'Ваша установленная рамка' : 'Ваш аватар')}</h2><p>{data.appearance.frameUrl ? '✓ Установлена' : 'Пока без рамки'}</p><small>Получение награды не меняет ваш выбор автоматически.</small></div><button type="button" disabled={busy || !data.appearance.frameUrl} onClick={() => void act({ action: 'select', frameId: null, revision: data.appearance.revision })}>Снять рамку</button></section>
        {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
        <nav className="reward-segmented" aria-label="Фильтры коллекции">{filters.map(([v,label]) => <button type="button" key={v} aria-pressed={filter === v} disabled={busy} onClick={() => void load(1,v)}>{label}</button>)}</nav>
        <p className="reward-result-count" aria-live="polite">Рамок: {data.total}</p>
        <div className="reward-grid reward-collection-grid" aria-busy={busy}>{data.frames.map(f => <article key={f.id} className={'reader-panel reward-collection-card'+(f.selected ? ' reward-collection-card--selected' : '')+(!f.owned ? ' reward-collection-card--locked' : '')}>
            <div className="reward-card-art"><UserAvatar name={name} size={136} appearance={{ avatarUrl: data.appearance.avatarUrl, frameUrl: f.image_url }}/></div>
            <div className="reward-card-copy"><h2>{f.title}</h2><span className={'reward-status'+(!f.owned ? ' reward-status--locked' : '')}>{f.selected ? '✓ Установлена' : f.owned ? '✓ Получена' : '♧ Не получена'}</span><p className="reward-frame-description">{f.description}</p><Conditions frame={f}/>{f.received_at && <small>Получена {new Date(f.received_at).toLocaleDateString('ru-RU')}</small>}</div>
            <footer className="reward-card-footer"><button type="button" disabled={busy} onClick={() => setPreview(f)}>Примерить</button>{obtain(f)}</footer>
        </article>)}</div>
        {!data.frames.length && <section className="reader-panel reward-empty"><h2>Здесь пока нет рамок</h2><p>Выберите другой фильтр или загляните позже.</p></section>}
        {data.pages > 1 && <nav className="reward-pagination" aria-label="Страницы коллекции"><button type="button" disabled={busy || data.page <= 1} onClick={() => void load(data.page-1)}>Назад</button><span>{data.page} / {data.pages}</span><button type="button" disabled={busy || data.page >= data.pages} onClick={() => void load(data.page+1)}>Далее</button></nav>}
        {preview && <FrameDialog title={'Примерка · ' + preview.title} onClose={() => setPreview(null)} busy={busy}>
            <div className="reward-preview"><UserAvatar name={name} size={196} appearance={{ avatarUrl: data.appearance.avatarUrl, frameUrl: preview.image_url }}/><div><h3>{preview.title}</h3><p>{preview.description}</p><Conditions frame={preview}/><p>{preview.owned ? 'Эта рамка есть в вашей коллекции.' : 'Это только примерка — право владения не изменится.'}</p>{preview.received_at && <p>Получена {new Date(preview.received_at).toLocaleDateString('ru-RU')}</p>}</div></div>
            {error && <p role="alert">{error}</p>}<footer className="reward-dialog-footer"><button type="button" disabled={busy} onClick={() => setPreview(null)}>Закрыть примерку</button>{obtain(preview)}</footer>
        </FrameDialog>}
    </div>;
}
