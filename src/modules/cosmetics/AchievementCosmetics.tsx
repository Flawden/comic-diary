"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from 'react';
import type { Frame } from './policy';
import { rewardRequest, uploadImage } from './client';
import { UserAvatar } from '@/shared/components/UserAvatar';
type Decoration = {
    id: number;
    title: string;
    state: string;
    image_id: string | null;
    category: string | null;
    rarity: string;
    revision: number;
    frames: {
        id: number;
        title: string;
        image_url: string | null;
        state: string;
    }[];
};
export function AchievementCosmetics() {
    const [query, setQuery] = useState(''), [rows, setRows] = useState<Decoration[]>([]), [frames, setFrames] = useState<Frame[]>([]), [chosen, setChosen] = useState<Decoration | null>(null), [image, setImage] = useState<string | null>(null), [category, setCategory] = useState(''), [rarity, setRarity] = useState('Обычная'), [linked, setLinked] = useState<number[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
    const endpoint = '/api/admin/achievements/cosmetics';
    async function load() { const [a, f] = await Promise.all([rewardRequest(endpoint), rewardRequest('/api/admin/cosmetics/frames')]); setRows(a); setFrames(f.frames); return a as Decoration[]; }
    useEffect(() => { const abort = new AbortController(); async function init() { try {
        const [a, f] = await Promise.all([fetch(endpoint, { signal: abort.signal }), fetch('/api/admin/cosmetics/frames', { signal: abort.signal })]);
        if (!a.ok || !f.ok)
            throw Error('Не удалось загрузить награды');
        const [av, fv] = await Promise.all([a.json(), f.json()]);
        if (!abort.signal.aborted) {
            setRows(av);
            setFrames(fv.frames);
        }
    }
    catch (e) {
        if (!abort.signal.aborted)
            setError((e as Error).message);
    } } void init(); return () => abort.abort(); }, []);
    function choose(d: Decoration | undefined) { setChosen(d ?? null); setImage(d?.image_id ?? null); setCategory(d?.category ?? ''); setRarity(d?.rarity ?? 'Обычная'); setLinked(d?.frames.map(f => f.id) ?? []); setMessage(''); }
    const options = [...frames, ...(chosen?.frames.filter(f => !frames.some(other => other.id === f.id)) ?? [])];
    return <section className="cosmetic-page reader-panel"><h2>Изображения и награды достижений</h2><p>Условия и даты достижений сохраняются. Новые награды получат и прежние владельцы достижения; явно отозванные источники не восстанавливаются.</p>{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}<button disabled={busy} onClick={() => void load().catch(e => setError(e.message))}>Обновить достижения и рамки</button><form onSubmit={async (e) => { e.preventDefault(); if (!chosen || busy)
        return; setBusy(true); setError(''); try {
        await rewardRequest(endpoint, { id: chosen.id, revision: chosen.revision, imageId: image, category, rarity, frameIds: linked });
        const fresh = await load();
        choose(fresh.find(d => d.id === chosen.id));
        setMessage('Оформление сохранено. Ранее заслуженные награды обработаны.');
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setBusy(false);
    } }}><fieldset disabled={busy}><label>Достижение<select aria-label="Достижение" value={chosen?.id ?? ''} onChange={e => choose(rows.find(d => d.id === Number(e.target.value)))}><option value="">Выберите достижение</option>{rows.filter(d => d.state !== 'ARCHIVED').map(d => <option key={d.id} value={d.id}>{d.title} · {d.state}</option>)}</select></label>{chosen && <><label>Категория<input maxLength={80} value={category} onChange={e => setCategory(e.target.value)}/></label><label>Редкость<input required maxLength={40} value={rarity} onChange={e => setRarity(e.target.value)} list="reward-rarities"/></label><datalist id="reward-rarities"><option>Обычная</option><option>Редкая</option><option>Эпическая</option><option>Легендарная</option></datalist><label>Изображение достижения · PNG/WebP, 64–2048 px, до 5 МиБ<input type="file" accept="image/png,image/webp" onChange={async (e) => { const file = e.target.files?.[0]; if (!file)
        return; setBusy(true); setError(''); try {
        setImage((await uploadImage(file, 'ACHIEVEMENT')).id);
    }
    catch (err) {
        setError((err as Error).message);
    }
    finally {
        setBusy(false);
        e.target.value = '';
    } }}/></label>{image && <><img className="reward-achievement-image" src={'/media/rewards/' + image + '.webp'} alt="Предпросмотр достижения"/><button type="button" onClick={() => setImage(null)}>Убрать изображение</button></>}<label>Найти рамку<input value={query} maxLength={120} onChange={e => setQuery(e.target.value)}/></label><button type="button" onClick={async () => { try {
        setFrames((await rewardRequest('/api/admin/cosmetics/frames?q=' + encodeURIComponent(query))).frames);
    }
    catch (e) {
        setError((e as Error).message);
    } }}>Найти рамки</button><fieldset><legend>Получаемые рамки (до 20)</legend>{options.filter(f => f.state === 'PUBLISHED' || linked.includes(f.id)).map(f => <label key={f.id}><input type="checkbox" disabled={f.state !== 'PUBLISHED' && !linked.includes(f.id)} checked={linked.includes(f.id)} onChange={() => setLinked(linked.includes(f.id) ? linked.filter(id => id !== f.id) : [...linked, f.id])}/>{f.title}</label>)}</fieldset><aside className="reader-panel"><h3>Предпросмотр наград · {chosen.title}</h3><p>{category} · {rarity}</p><div className="reward-actions">{options.filter(f => linked.includes(f.id)).map(f => <div key={f.id}><UserAvatar name="Читатель" size={96} appearance={{ avatarUrl: null, frameUrl: f.image_url }}/><p>{f.title}</p></div>)}</div></aside><button>Сохранить оформление и награды</button></>}</fieldset></form></section>;
}
