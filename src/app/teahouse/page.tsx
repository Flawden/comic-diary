import {noteDisplay} from '@/modules/teahouse-notes/service';
import {TeaNotesCard} from '@/modules/teahouse-notes/TeaNotesCard';
export const dynamic='force-dynamic';
export default async function TeahousePage(){return <div className="teahouse-page"><header className="personal-hero"><div><p className="design-eyebrow">Чайная Белого Дракона</p><h1>Записки чайной</h1><p>Небольшая пауза между историями. Налейте чаю и устройтесь поудобнее.</p></div></header><TeaNotesCard {...await noteDisplay('CATALOG')}/></div>;}
