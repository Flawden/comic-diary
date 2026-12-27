"use client";
import { rewardDateTime } from './display-date';
import {useEffect,useState} from 'react';
import type {PublicAppearance} from '@/modules/appearance/policy';
import {UserAvatar} from '@/shared/components/UserAvatar';
import {FrameDialog} from './RewardDialog';
import {rewardRequest} from './client';
import type {AdminFrame} from './FrameDialogs';
type Version={revision:number;title:string;description:string;media_id:string|null;image_url:string|null;reason:string;operation:string;restored_from:number|null;created_at:string;actor_name:string|null};
export function FrameVersions({frame,appearance,name,onSaved,disabled=false}:{frame:AdminFrame;appearance?:PublicAppearance;name:string;onSaved:()=>Promise<void>;disabled?:boolean}) {
 const [rows,setRows]=useState<Version[]>([]),[next,setNext]=useState<number|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[target,setTarget]=useState<Version|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
 useEffect(()=>{const abort=new AbortController();void fetch('/api/admin/cosmetics/frames?versions=1&id='+frame.id,{signal:abort.signal}).then(async r=>{if(!r.ok)throw Error('Не удалось загрузить версии');return r.json();}).then(r=>{setRows(r.versions);setNext(r.next);}).catch(e=>{if(!abort.signal.aborted)setError(e.message);});return()=>abort.abort();},[frame.id]);
 return <><details className="reward-version-history"><summary>История оформления</summary>
 {disabled&&<p className="reward-hint">Перед откатом сохраните или отмените несохранённые изменения.</p>}
 <p className="reward-hint">Откат меняет только внешний вид. Владельцы, источники и выбранная рамка сохраняются.</p>
 {rows.map(v=><article key={v.revision} className="reward-version-row"><UserAvatar name={name} size={64} appearance={{avatarUrl:appearance?.avatarUrl??null,frameUrl:v.image_url}}/><div><strong>Версия {v.revision} · {v.title}</strong><p>{v.reason}</p><small>{rewardDateTime(v.created_at)} · {v.actor_name??(v.operation==='BASELINE'?'Исходная версия':'Автор недоступен')} · {v.operation==='ROLLBACK'?'Откат к версии '+v.restored_from:v.operation==='EDIT'?'Изменение':'Исходное оформление'}</small></div><button type="button" disabled={disabled||busy||!!frame.legacy_key||frame.state==='DRAFT'||frame.state==='ARCHIVED'&&v.media_id!==frame.media_id||v.title===frame.title&&v.description===frame.description&&v.media_id===frame.media_id} onClick={()=>{setTarget(v);setReason('');setConfirmed(false);setError('');}}>Откатить к версии {v.revision}</button></article>)}
 {!rows.length&&!error&&<p>Предыдущее оформление будет сохранено при первом изменении.</p>}
 {next!==null&&<button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{const r=await rewardRequest('/api/admin/cosmetics/frames?versions=1&id='+frame.id+'&before='+next);setRows(old=>[...old,...r.versions]);setNext(r.next);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Показать более ранние версии</button>}
 {error&&!target&&<p role="alert">{error}</p>}</details>
 {target&&<FrameDialog title={'Откат оформления · версия '+target.revision} onClose={()=>setTarget(null)} busy={busy} dirty={!!reason||confirmed}>
 <div className="reward-design-comparison"><section><h3>Сейчас</h3><UserAvatar name={name} size={112} appearance={{avatarUrl:appearance?.avatarUrl??null,frameUrl:frame.image_url}}/><strong>{frame.title}</strong><p>{frame.description}</p></section><section><h3>После отката</h3><UserAvatar name={name} size={112} appearance={{avatarUrl:appearance?.avatarUrl??null,frameUrl:target.image_url}}/><strong>{target.title}</strong><p>{target.description}</p></section></div>
 <p role="note">Владельцев: {frame.owners}. После обновления страницы все текущие носители увидят это оформление. Права и выбор пользователей не изменятся.</p>
 <label>Причина отката<input required maxLength={240} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
 <label className="reward-switch"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю откат оформления для текущих владельцев</label>
 {error&&<p role="alert">{error}</p>}<footer className="reward-dialog-footer"><button type="button" disabled={busy} onClick={()=>setTarget(null)}>Отмена отката</button><button type="button" className="reward-primary" disabled={busy||!confirmed||!reason.trim()} onClick={async()=>{setBusy(true);setError('');try{await rewardRequest('/api/admin/cosmetics/frames',{action:'rollback-design',id:frame.id,revision:frame.revision,version:target.revision,reason,confirmed});await onSaved();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Подтвердить откат</button></footer>
 </FrameDialog>}</>;
}
