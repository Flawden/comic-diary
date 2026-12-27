"use client";
import { useId, useRef, useState, type FormEvent } from 'react';
import { FrameDialog } from './RewardDialog';
import { FrameVersions } from './FrameVersions';
import { UserAvatar } from '@/shared/components/UserAvatar';
import type { PublicAppearance } from '@/modules/appearance/policy';
import type { Frame } from './policy';
import { rewardRequest, uploadImage } from './client';
import { UserPicker } from './UserPicker';
import { FrameAchievementsPicker, type AchievementOptions } from './FrameAchievementsPicker';
export type AdminFrame = Frame & { admin_note: string };
const endpoint = '/api/admin/cosmetics/frames';
export function FrameEditor({ frame, appearance, name, onClose, onSaved }: { frame: AdminFrame | null; appearance?: PublicAppearance; name: string; onClose: () => void; onSaved: () => Promise<void> }) {
    const [title, setTitle] = useState(frame?.title ?? ''), [description, setDescription] = useState(frame?.description ?? ''), [note, setNote] = useState(frame?.admin_note ?? '');
    const [image, setImage] = useState<{ id: string | null; url: string } | null>(frame?.image_url ? { id: frame.media_id, url: frame.image_url } : null);
    const [publicEnabled, setPublic] = useState(frame?.public_enabled ?? false), [users, setUsers] = useState<number[]>([]), [achievements, setAchievements] = useState<number[]>(frame?.rewards.map(a => a.id) ?? []);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [partial, setPartial] = useState(false);
    const [designReason,setDesignReason]=useState(''),[confirmed,setConfirmed]=useState(false);
    const [imageError, setImageError] = useState('');
    const imageHint = useId(), imageErrorId = useId();
    const working = useRef<AdminFrame | null>(frame), request = useRef(crypto.randomUUID()), grant = useRef(crypto.randomUUID()), hint = useId();
    const draft = !frame || frame.state === 'DRAFT', archived = frame?.state === 'ARCHIVED', protectedFrame = frame?.legacy_key === 'beta_dragon_2026';
    const mutable = !protectedFrame, imageMutable = mutable && !archived;
    const designChanged = !!frame && !draft && (title !== frame.title || description !== frame.description || image?.id !== frame.media_id);
    const dirty = title !== (frame?.title ?? '') || description !== (frame?.description ?? '') || note !== (frame?.admin_note ?? '') || image?.url !== frame?.image_url && !!image || publicEnabled !== (frame?.public_enabled ?? false) || users.length > 0 || achievements.join(',') !== (frame?.rewards.map(a => a.id) ?? []).join(',');
    const distribution = publicEnabled || users.length > 0 || achievements.length > 0;
    function changed() { setConfirmed(false); if (!working.current) request.current = crypto.randomUUID(); }
    async function save(publish: boolean) {
        if (busy || partial || draft && !image?.id || designChanged && (!confirmed || !designReason.trim())) return;
        setBusy(true); setError('');
        let savedAny = false;
        try {
            let current = working.current;
            if (!current) {
                current = await rewardRequest(endpoint, { action: 'create', requestId: request.current, title, description, mediaId: image!.id, adminNote: note });
                working.current = current; savedAny = true;
            } else if (current.state === 'DRAFT') {
                current = await rewardRequest(endpoint, { action: 'save', id: current.id, revision: current.revision, title, description, mediaId: image!.id, adminNote: note });
                working.current = current; savedAny = true;
            } else {
                if (designChanged) {
                    current = await rewardRequest(endpoint,{action:'edit-design',id:current.id,revision:current.revision,title,description,mediaId:image!.id,reason:designReason,confirmed});
                    working.current=current;savedAny=true;
                }
                if (note !== current!.admin_note) {
                const result = await rewardRequest(endpoint, { action: 'notes', id: current!.id, revision: current!.revision, adminNote: note });
                current = { ...current!, admin_note: note, revision: result.revision }; working.current = current; savedAny = true;
                }
            }
            if (!current) throw Error('Не удалось создать рамку');
            if (publish && current.state === 'DRAFT') {
                const result = await rewardRequest(endpoint, { action: 'publish', id: current.id, revision: current.revision });
                current = { ...current, state: 'PUBLISHED', revision: result.revision }; working.current = current; savedAny = true;
            }
            if (current.state === 'PUBLISHED') {
                if (current.public_enabled !== publicEnabled) {
                    const result = await rewardRequest(endpoint, { action: 'public', id: current.id, revision: current.revision, enabled: publicEnabled });
                    current = { ...current, public_enabled: publicEnabled, revision: result.revision }; working.current = current; savedAny = true;
                }
                if (!publicEnabled) {
                    const result = await rewardRequest('/api/admin/cosmetics/frame-achievements', { id: current.id, revision: current.revision, achievementIds: achievements });
                    current = { ...current, revision: result.revision }; working.current = current; savedAny = true;
                    if (users.length) await rewardRequest(endpoint, { action: 'grant', id: current.id, userIds: users, requestId: grant.current, reason: 'Персональная выдача при настройке рамки' });
                }
            }
            await onSaved();
        } catch (e) {
            setError((e as Error).message); setPartial(savedAny);
        } finally { setBusy(false); }
    }
    function submit(e: FormEvent) { e.preventDefault(); void save(draft); }
    return <FrameDialog title={frame ? 'Редактировать рамку' : 'Новая рамка'} onClose={onClose} busy={busy} dirty={!!dirty}>
        <form onSubmit={submit}>
            <fieldset disabled={busy || partial}>
                <div className="reward-editor-layout"><div className="reward-editor-art">
                    <div className="reward-upload-preview"><UserAvatar name={name} size={188} appearance={{ avatarUrl: appearance?.avatarUrl ?? null, frameUrl: image?.url ?? null }}/></div>
                    {imageMutable && <label className="reward-upload-label">Изображение рамки<input type="file" accept="image/png,image/webp" aria-invalid={!!imageError} aria-describedby={imageError ? imageErrorId : imageHint} onChange={async e => {
                        const input = e.currentTarget, file = input.files?.[0]; if (!file) return; setBusy(true); setError(''); setImageError('');
                        try { setImage(await uploadImage(file, 'FRAME')); changed(); } catch (err) { setImageError((err as Error).message); }
                        finally { setBusy(false); input.value = ''; }
                    }}/></label>}
                    {imageError ? <div className="reward-upload-error" id={imageErrorId} role="alert"><strong>Не удалось загрузить рамку</strong><p>{imageError}</p><small>Квадратное изображение PNG или WebP с прозрачным фоном. Размер: от 64 × 64 до 2048 × 2048 пикселей. Максимальный вес файла — 5 МиБ.</small></div> : <small id={imageHint}>PNG/WebP с прозрачностью · квадрат 64–2048 px · до 5 МиБ</small>}
                </div><div className="reward-editor-fields">
                    <label>Название<input required maxLength={80} readOnly={!mutable} value={title} onChange={e => { setTitle(e.target.value); changed(); }}/></label>
                    <label>Публичное описание<textarea aria-label="Публичное описание" maxLength={500} readOnly={!mutable} value={description} onChange={e => { setDescription(e.target.value); changed(); }}/></label>
                    {protectedFrame && <p className="reward-hint">Историческая бета-рамка защищена от изменения оформления.</p>}{archived && <p className="reward-hint">В архиве можно изменить текст; изображение сохраняется.</p>}
                    <label>Внутреннее примечание<textarea aria-label="Внутреннее примечание" maxLength={2000} value={note} onChange={e => { setNote(e.target.value); changed(); }}/><small>Видно только администраторам.</small></label>
                </div></div>
                {designChanged && <section className="reward-design-review"><h3>Проверьте изменение оформления</h3><div className="reward-design-comparison"><section><h4>До изменения</h4><UserAvatar name={name} size={112} appearance={{avatarUrl:appearance?.avatarUrl??null,frameUrl:frame!.image_url}}/><strong>{frame!.title}</strong><p>{frame!.description}</p></section><section><h4>После изменения</h4><UserAvatar name={name} size={112} appearance={{avatarUrl:appearance?.avatarUrl??null,frameUrl:image?.url??null}}/><strong>{title}</strong><p>{description}</p></section></div><p role="note">Владельцев: {frame!.owners}. Новое оформление применяется ко всем текущим носителям после обновления страницы. Права, даты получения и выбор сохраняются.</p><label>Причина изменения<input required maxLength={240} value={designReason} onChange={e=>setDesignReason(e.target.value)}/></label><label className="reward-switch"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю изменение оформления для текущих владельцев</label></section>}
                <section className="reward-distribution"><h3>Способы получения</h3>
                    <label className="reward-switch"><input type="checkbox" role="switch" disabled={archived} checked={publicEnabled} aria-describedby={hint} onChange={e => setPublic(e.target.checked)}/><span>Доступно всем</span></label>
                    <p id={hint} className="reward-hint">{publicEnabled ? 'Сохранённые персональные права и связи с достижениями остаются. Выключите общую доступность, чтобы изменить настройки ниже.' : 'Разные источники владения независимы. Новая выдача не устанавливает рамку пользователю.'}</p>
                    <fieldset disabled={publicEnabled || archived}><legend>Персональная выдача и достижения</legend>
                        <details open={users.length > 0 || undefined}><summary>Дополнительно выдать пользователям · выбрано {users.length}</summary><UserPicker value={users} onChange={setUsers} frameId={frame?.id}/></details>
                        <details open={achievements.length > 0 || undefined}><summary>За достижения · выбрано {achievements.length}</summary><FrameAchievementsPicker frameId={frame?.id} value={achievements} onChange={setAchievements} initial={frame ? { rows: [], selected: frame.rewards, frameRevision: frame.revision, page: 1, pages: 1, total: 0 } : undefined}/></details>
                    </fieldset>
                    {draft && <p className="reward-hint">Настройки выдачи применяются только при явной публикации. Черновик сохраняется без выдач.</p>}
                </section>
            </fieldset>
            {error && <p role="alert">{error}</p>}
            {partial && <p role="alert">Часть настроек могла сохраниться. Закройте окно и откройте карточку заново, чтобы проверить состояние перед повтором.</p>}
            <footer className="reward-dialog-footer"><button type="button" disabled={busy} onClick={onClose}>Отмена</button>
                {draft && <button type="button" disabled={busy || partial || distribution || !image?.id || !title.trim()} onClick={() => void save(false)}>Сохранить черновик</button>}
                <button className="reward-primary" disabled={busy || partial || draft && (!image?.id || !title.trim()) || designChanged && (!confirmed || !designReason.trim())}>{busy ? 'Сохранение…' : draft ? 'Сохранить и опубликовать' : 'Сохранить'}</button>
            </footer>
        </form>
        {frame && !draft && !partial && <FrameVersions frame={frame} appearance={appearance} name={name} onSaved={onSaved} disabled={!!dirty||busy}/>}
    </FrameDialog>;
}
export function PersonalGrantDialog({ frame, onClose, onSaved }: { frame: AdminFrame; onClose: () => void; onSaved: () => Promise<void> }) {
    const [users, setUsers] = useState<number[]>([]), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const request = useRef(crypto.randomUUID());
    async function act(revoke: boolean) {
        if (busy || !users.length || !reason.trim()) return;
        setBusy(true); setError('');
        try { await rewardRequest(endpoint, { action: revoke ? 'revoke-personal' : 'grant', id: frame.id, userIds: users, reason, ...(!revoke ? { requestId: request.current } : {}) }); await onSaved(); }
        catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    }
    return <FrameDialog title="Выдать пользователям" onClose={onClose} busy={busy} dirty={users.length > 0}>
        <p className="reward-modal-subtitle">{frame.title}</p><fieldset disabled={busy}><UserPicker frameId={frame.id} value={users} onChange={ids => { setUsers(ids); request.current = crypto.randomUUID(); }}/><label>Причина действия<input required maxLength={240} value={reason} onChange={e => setReason(e.target.value)}/></label></fieldset>
        <p className="reward-hint">Отзыв снимает только персональные источники выбранных пользователей. Другие источники и история сохраняются.</p>
        {error && <p role="alert">{error}</p>}<footer className="reward-dialog-footer"><button type="button" disabled={busy} onClick={onClose}>Отмена</button><button type="button" disabled={busy || !users.length || !reason.trim()} onClick={() => void act(true)}>Отозвать персональное право</button><button className="reward-primary" type="button" disabled={busy || !users.length || !reason.trim()} onClick={() => void act(false)}>Выдать выбранным</button></footer>
    </FrameDialog>;
}
export function FrameAchievementsDialog({ frame, initial, onClose, onSaved }: { frame: AdminFrame; initial: AchievementOptions; onClose: () => void; onSaved: () => Promise<void> }) {
    const [selected, setSelected] = useState(initial.selected.map(a => a.id)), [busy, setBusy] = useState(false), [error, setError] = useState('');
    return <FrameDialog title="Связать с достижениями" onClose={onClose} busy={busy} dirty={selected.join(',') !== initial.selected.map(a => a.id).join(',')}>
        <p className="reward-modal-subtitle">{frame.title}</p><fieldset disabled={busy}><FrameAchievementsPicker frameId={frame.id} initial={initial} value={selected} onChange={setSelected}/></fieldset>
        {error && <p role="alert">{error}</p>}<footer className="reward-dialog-footer"><button type="button" disabled={busy} onClick={onClose}>Отмена</button><button type="button" className="reward-primary" disabled={busy} onClick={async () => { setBusy(true); setError(''); try { await rewardRequest('/api/admin/cosmetics/frame-achievements', { id: frame.id, revision: initial.frameRevision, achievementIds: selected }); await onSaved(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>Сохранить связи</button></footer>
    </FrameDialog>;
}
export function FrameStateDialog({ frame, action, onClose, onSaved }: { frame: AdminFrame; action: 'public' | 'archive'; onClose: () => void; onSaved: () => Promise<void> }) {
    const [recall, setRecall] = useState(false), [reason, setReason] = useState('');
    const [enabled, setEnabled] = useState(frame.public_enabled), [busy, setBusy] = useState(false), [error, setError] = useState('');
    return <FrameDialog title={action === 'archive' ? 'Архивировать рамку' : 'Доступно всем'} onClose={onClose} busy={busy} dirty={enabled !== frame.public_enabled}>
        <p className="reward-modal-subtitle">{frame.title}</p>{action === 'public' && <label className="reward-switch"><input type="checkbox" role="switch" checked={enabled} disabled={busy} onChange={e => setEnabled(e.target.checked)}/><span>Доступно всем</span></label>}
        <p>Уже полученные рамки сохранятся. {action === 'public' ? 'Сохранённые персональные настройки и связи с достижениями не удаляются. При включении награду получат существующие и будущие пользователи.' : 'Новые выдачи прекратятся. Архивирование не отзывает существующее владение.'}</p>
        {action === 'public' && <details className="reward-explicit-recall"><summary>Явный отзыв общедоступных прав</summary><p>Отдельное действие: остановит общую выдачу и отзовёт только PUBLIC-источники. Другие источники останутся. Обычное выключение доступности этого не делает.</p><label><input type="checkbox" checked={recall} disabled={busy} onChange={e => setRecall(e.target.checked)}/> Подтверждаю явный отзыв</label><label>Причина отзыва<input maxLength={240} value={reason} disabled={busy} onChange={e => setReason(e.target.value)}/></label></details>}
        {error && <p role="alert">{error}</p>}<footer className="reward-dialog-footer"><button type="button" disabled={busy} onClick={onClose}>Отмена</button><button type="button" className="reward-primary" disabled={busy || recall && !reason.trim()} onClick={async () => { setBusy(true); try { await rewardRequest(endpoint, recall ? { action: 'recall-public', id: frame.id, reason } : { action, id: frame.id, revision: frame.revision, ...(action === 'public' ? { enabled } : {}) }); await onSaved(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>{recall ? 'Отозвать общедоступные права' : action === 'archive' ? 'Архивировать' : 'Сохранить доступность'}</button></footer>
    </FrameDialog>;
}
