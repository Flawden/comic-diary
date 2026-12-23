"use client";
import { useState } from 'react';
import Link from 'next/link';
import { UserAvatar } from '@/shared/components/UserAvatar';
import type { Frame } from './policy';
import type { PublicAppearance } from '@/modules/appearance/policy';
import { rewardRequest } from './client';
type Source = {
    id: string;
    frame_id: number;
    kind: string;
    achievement_title: string|null;
    granted_at: string;
    revoked_at: string | null;
};
export type CollectionData = {
    page: number;
    total: number;
    pages: number;
    frames: Frame[];
    sources: Source[];
    appearance: PublicAppearance & {
        revision: number;
    };
};
const kinds: Record<string, string> = { MANUAL: 'Персональная выдача', PUBLIC: 'Общедоступная выдача', ACHIEVEMENT: 'Достижение', LEGACY: 'Бета-тестирование' };
export function FrameCollection({ initial, name }: {
    initial: CollectionData;
    name: string;
}) {
    const [data, setData] = useState(initial), [preview, setPreview] = useState<number | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [filter, setFilter] = useState('all');
    async function act(body: unknown) { if (busy)
        return; setBusy(true); setError(''); try {
        await rewardRequest('/api/account/frames', body);
        const fresh = await rewardRequest('/api/account/frames?page=' + data.page + '&availability=' + filter);
        setData(fresh);
        window.dispatchEvent(new CustomEvent('account-appearance-updated', { detail: fresh.appearance }));
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } }
    async function load(page = 1, availability = filter) { if (busy)
        return; setBusy(true); setError(''); try {
        setData(await rewardRequest('/api/account/frames?page=' + page + '&availability=' + availability));
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } }
    const chosen = data.frames.find(f => f.id === preview);
    return <div className="cosmetic-page"><header><p className="design-eyebrow">Личное пространство</p><h1>Коллекция рамок</h1><p>Награды не меняют оформление автоматически. Выберите то, что нравится вам.</p><Link href="/account">Вернуться в профиль</Link></header><section className="reader-panel reward-preview"><UserAvatar name={name} size={160} appearance={{ avatarUrl: data.appearance.avatarUrl, frameUrl: chosen ? chosen.image_url : data.appearance.frameUrl }}/><div><h2>{chosen?.title || 'Ваше оформление'}</h2><p>{chosen?.description || 'Нажмите «Примерить» у рамки ниже.'}</p><button disabled={busy} onClick={() => void act({ action: 'select', frameId: null, revision: data.appearance.revision })}>Снять установленную рамку</button></div></section>{error && <p role="alert">{error}</p>}<label>Показать<select aria-label="Показать" value={filter} disabled={busy} onChange={e => { setFilter(e.target.value); void load(1, e.target.value); }}><option value="all">Все рамки</option><option value="owned">Полученные</option><option value="available">Доступные для получения</option></select></label><p>Рамок: {data.total}</p><nav className="reward-actions" aria-label="Страницы коллекции"><button disabled={busy || data.page <= 1} onClick={() => void load(data.page - 1)}>Назад</button><span>{data.page} / {data.pages}</span><button disabled={busy || data.page >= data.pages} onClick={() => void load(data.page + 1)}>Далее</button></nav><div className="reward-grid">{data.frames.map(f => <article className="reader-panel" key={f.id}><UserAvatar name={name} size={112} appearance={{ avatarUrl: data.appearance.avatarUrl, frameUrl: f.image_url }}/><h2>{f.title}</h2><p>{f.description}</p>{f.selected && <strong>Установлена</strong>}{f.received_at && <p>Получена {new Date(f.received_at).toLocaleDateString('ru-RU')}</p>}<p>{f.public_enabled ? 'Общедоступная награда' : f.rewards.length ? 'За достижение: ' + f.rewards.map(r => r.title).join(', ') : 'Выдаётся администратором'}</p>{data.sources.filter(s => s.frame_id === f.id).map(s => <small className="reward-source" key={s.id}>{kinds[s.kind]}{s.achievement_title?' «'+s.achievement_title+'»':''} · {s.revoked_at ? 'отозвана' : new Date(s.granted_at).toLocaleDateString('ru-RU')}</small>)}<div className="reward-actions"><button onClick={() => setPreview(f.id)}>Примерить</button>{f.owned ? <button disabled={busy || f.selected} onClick={() => void act({ action: 'select', frameId: f.id, revision: data.appearance.revision })}>Установить</button> : f.public_enabled ? <button disabled={busy || data.sources.some(s => s.frame_id === f.id && s.kind === 'PUBLIC' && s.revoked_at !== null)} onClick={() => void act({ action: 'claim', id: f.id })}>Получить</button> : <>{f.rewards.length ? <Link href="/account#profile-achievements">Условия достижения</Link> : <small>Ожидает персональной выдачи</small>}</>}</div></article>)}</div>{!data.frames.length && <p>Новые рамки скоро появятся здесь.</p>}</div>;
}
