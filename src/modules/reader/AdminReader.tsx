'use client';
import { useEffect, useRef, useState } from 'react';
import type { ReaderData } from './Reader';
import './reader.css';
export function AdminReader({ comicId,chapterId }: {
    comicId: number;
    chapterId?:number;
}) {
    const [draft, setDraft] = useState<ReaderData>(), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [reattach, setReattach] = useState(false), [legacyMapping,setLegacyMapping]=useState(''),[editions, setEditions] = useState<{
        id: string;
        state: string;
        revision: number;
    }[]>([]);
    const files = useRef(new Map<string, File>()), request = useRef(crypto.randomUUID());
    async function list() { const r = await fetch(`/api/reader/editions?comicId=${comicId}${chapterId?`&chapterId=${chapterId}`:""}`); if (r.ok)
        setEditions(await r.json());
    else
        setMessage(`Недоступно (${r.status})`); }
    useEffect(() => { let active = true; fetch(`/api/reader/editions?comicId=${comicId}${chapterId?`&chapterId=${chapterId}`:""}`).then(r => { if (!r.ok)
        throw Error('Недоступно'); return r.json(); }).then(v => { if (active)
        setEditions(v); }).catch(() => { if (active)
        setMessage('Не удалось получить редакции'); }); return () => { active = false; }; }, [comicId,chapterId]);
    async function post(url: string, body: unknown) { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok)
        {const problem=await r.json().catch(()=>({}));throw Error(problem.error==='legacy_pagination_mapping_required'?'Нужна проверенная карта соответствия старой пагинации. Совпадения количества страниц недостаточно.':problem.error==='pagination_length_conflict'?'Количество страниц отличается от настройки произведения. Старые данные не изменены.':`Операция не выполнена (${r.status}): ${problem.error??''}`);} return r.json(); }
    async function choose(selected: FileList | null) { if (!selected?.length)
        return; const chosen = Array.from(selected); if (chosen.length > 500 || chosen.some(f => !['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 12 * 1024 ** 2)) {
        setMessage('JPEG/PNG/WebP, до 500 страниц и 12 MiB на файл');
        return;
    } files.current = new Map(chosen.map(f => [f.name, f])); if (files.current.size !== chosen.length) {
        setMessage('Имена файлов должны быть уникальны');
        return;
    } if (reattach && draft?.edition.state === 'DRAFT') {
        if (chosen.some(f => !draft.pages.some(p => p.filename === f.name))) {
            setMessage('Имена не совпадают с текущей редакцией');
            return;
        }
        setMessage('Файлы привязаны к текущему черновику для повторной загрузки.');
        return;
    } setBusy(true); try {
        const d = await post('/api/reader/draft', {comicId,chapterId,requestId: request.current, names: chosen.map(f => f.name) });
        setDraft(d);
        request.current = crypto.randomUUID();
        setMessage('Черновик создан. Проверьте естественный порядок.');
        await list();
    }
    catch (e) {
        setMessage(String(e));
    }
    finally {
        setBusy(false);
    } }
    async function transfer() { if (!draft)
        return; setBusy(true); let latest = draft; let failed = 0; try {
        for (const p of draft.pages.filter(p => p.status !== 'READY')) {
            const f = files.current.get(p.filename);
            if (!f) {
                failed++;
                continue;
            }
            try {
                const r = await fetch(`/api/reader/upload/${p.id}`, { method: 'POST', body: f });
                if (!r.ok) {
                    failed++;
                    continue;
                }
                latest = await r.json();
                setDraft(latest);
            }
            catch {
                failed++;
            }
        }
        setMessage(failed ? `Не загружено: ${failed}. Повторите только оставшиеся.` : 'Все страницы проверены. Можно открыть предпросмотр.');
    }
    finally {
        setBusy(false);
    } }
    async function move(i: number, delta: number) { if (!draft)
        return; const ids = draft.pages.map(p => p.id); [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]]; setBusy(true); try {
        setDraft(await post('/api/reader/mutate', { action: 'reorder', editionId: draft.edition.id, revision: draft.edition.revision, ids }));
    }
    catch (e) {
        setMessage(String(e));
    }
    finally {
        setBusy(false);
    } }
    async function publish() { if (!draft || !confirm('Опубликовать эту редакцию и включить внутреннее чтение выбранной цели?'))
        return; setBusy(true); try {
        setDraft(await post('/api/reader/mutate', { action: 'publish', editionId: draft.edition.id, revision: draft.edition.revision, manifestRevision:draft.edition.revision,...(legacyMapping.trim()?{legacyMapping:JSON.parse(legacyMapping)}:{}) }));
        setMessage('Редакция опубликована. Исторические отметки и оценки сохранены.');
        await list();
    }
    catch (e) {
        setMessage(String(e));
    }
    finally {
        setBusy(false);
    } }
    async function retire(){if(!draft||!confirm('Снять редакцию с публикации? Страницы и история сохранятся; текущая внутренняя читалка будет отключена.'))return;setBusy(true);try{setDraft(await post('/api/reader/mutate',{action:'retire',editionId:draft.edition.id,revision:draft.edition.revision}));setMessage('Редакция снята с публикации. Данные не удалены.');await list();}catch(e){setMessage(String(e));}finally{setBusy(false);}}
    const readyPages = draft?.pages.filter(page => page.status === 'READY').length ?? 0;
    const activeStep = !draft ? 0 : draft.edition.state === 'PUBLISHED' ? 3 : readyPages === draft.pages.length ? 2 : 1;
    return <section className="reader-admin"><p className="design-eyebrow">Студия Dracoteka · публикация страниц</p>
      <ol className="reader-upload-steps" aria-label="Этапы публикации">{['Выбор файлов','Загрузка','Проверка','Публикация'].map((label,index)=><li key={label} aria-current={activeStep===index?'step':undefined}><span>{index+1}</span>{label}</li>)}</ol>
      <h1>Страницы и редакции {chapterId?"главы":"произведения"}</h1><p>JPEG, PNG, WebP · естественный порядок · неизменяемые опубликованные редакции</p><label className="reader-upload-dropzone" onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();if(!busy)void choose(event.dataTransfer.files);}}><svg aria-hidden="true" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M12 17V3m-5 5 5-5 5 5M3 15v6h18v-6"/></svg><strong>Перетащите страницы сюда</strong><span>или выберите файлы · JPEG, PNG, WebP · до 500 страниц</span><input aria-label="Страницы произведения" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={e => void choose(e.target.files)}/></label><label><input type="checkbox" checked={reattach} onChange={e => setReattach(e.target.checked)}/> Привязать выбранные файлы к текущему черновику для повтора</label><p role="status">{message}</p>{draft&&<div className="reader-upload-progress"><span>Проверено страниц: {readyPages} из {draft.pages.length}</span><progress max={draft.pages.length||1} value={readyPages}/></div>}{!chapterId&&<details><summary>Соответствие старой пагинации</summary><p>Одинаковое количество страниц не доказывает соответствие. При историческом прогрессе требуется проверенная карта pageIds и evidence; без неё публикация отклоняется.</p><button type="button" disabled={!draft} onClick={()=>{if(draft)setLegacyMapping(JSON.stringify({pageIds:draft.pages.map(p=>p.id),evidence:""},null,2));}}>Подготовить шаблон карты для проверки</button><label>Проверенная карта JSON<textarea aria-label="Карта пагинации" value={legacyMapping} onChange={e=>setLegacyMapping(e.target.value)}/></label></details>}{draft && <><p>Редакция {draft.edition.state} · revision {draft.edition.revision} · {draft.pages.length} стр.</p><button disabled={busy || draft.edition.state !== 'DRAFT'} onClick={() => void transfer()}>Загрузить / повторить неудачные</button> <a href={`/read/${comicId}${chapterId?`/chapter/${chapterId}`:""}?preview=${draft.edition.id}`} target="_blank" rel="noopener noreferrer">Предпросмотр</a> <button disabled={busy || draft.edition.state !== 'DRAFT' || draft.pages.some(p => p.status !== 'READY')} onClick={() => void publish()}>Опубликовать</button><button disabled={busy||draft.edition.state==='DRAFT'} onClick={async()=>{try{setDraft(await post('/api/reader/mutate',{action:'clone',editionId:draft.edition.id,requestId:crypto.randomUUID()}));await list();}catch(e){setMessage(String(e));}}}>Создать новую редакцию на основе этой</button><button disabled={busy||draft.edition.state!=='PUBLISHED'} onClick={()=>void retire()}>Снять с публикации</button><div className="reader-admin-list">{draft.pages.map((p, i) => <div className="reader-admin-row" key={p.id}><button disabled={busy||draft.edition.state!=='DRAFT'||p.status!=='READY'} onClick={async()=>{try{setDraft(await post('/api/reader/mutate',{action:'replace',editionId:draft.edition.id,revision:draft.edition.revision,pageId:p.id}));setReattach(true);setMessage('Выберите файл с тем же именем и повторите загрузку. Старая опубликованная страница сохранена.');}catch(e){setMessage(String(e));}}}>Заменить страницу</button><span>{p.position}. {p.filename} · {p.status}{p.width ? ` · ${p.width}×${p.height}` : ''}</span><button aria-label={`Страница ${i + 1} вверх`} disabled={busy || i === 0 || draft.edition.state !== 'DRAFT'} onClick={() => void move(i, -1)}>↑</button><button aria-label={`Страница ${i + 1} вниз`} disabled={busy || i === draft.pages.length - 1 || draft.edition.state !== 'DRAFT'} onClick={() => void move(i, 1)}>↓</button></div>)}</div></>}<h2>Редакции</h2>{editions.map(e => <p key={e.id}>{e.state} · {e.id} · r{e.revision} <button disabled={busy} onClick={async () => { const r = await fetch(`/api/reader/edition?comicId=${comicId}${chapterId?`&chapterId=${chapterId}`:""}&preview=${e.id}`); if (r.ok)
        setDraft(await r.json());
    else
        setMessage('Редакция недоступна'); }}>Открыть редакцию</button></p>)}</section>;
}
