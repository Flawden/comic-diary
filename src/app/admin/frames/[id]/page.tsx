import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { frameHistory } from '@/modules/cosmetics/service';
import { SourceAction } from '@/modules/cosmetics/SourceAction';
import { sourceLabels, eventLabels } from '@/modules/cosmetics/policy';
export const dynamic = 'force-dynamic';
export default async function Page({ params, searchParams }: {
    params: Promise<{
        id: string;
    }>;
    searchParams: Promise<{
        sourcesBefore?: string;
        eventsBefore?: string;
    }>;
}) {
    const s = await getCurrentSession();
    if (!s)
        redirect('/login?next=%2Fadmin%2Fframes');
    if (s.user.role !== 'ADMIN')
        return <h1>Доступ запрещён</h1>;
    const id = Number((await params).id), query = await searchParams, sb = Number(query.sourcesBefore ?? 0), eb = Number(query.eventsBefore ?? 0);
    if (!Number.isSafeInteger(id) || id < 1 || ![sb, eb].every(n => Number.isSafeInteger(n) && n >= 0))
        notFound();
    const data = await frameHistory({ userId: s.user.id, sessionId: s.sessionId }, id, sb, eb);
    return <div className="cosmetic-page"><Link href="/admin/frames">В каталог рамок</Link><h1>{data.frame.title} · история</h1><section className="reader-panel"><h2>Источники владения</h2><p>Каждый источник независим. Автоматические повторные проверки не восстанавливают отозванные источники.</p>{data.sources.map(source => <article key={source.id}><h3>{source.display_name || 'Читатель'} · #{source.user_id}</h3><p>{sourceLabels[source.kind] ?? source.kind} · {new Date(source.granted_at).toLocaleString('ru-RU')} · {source.revoked_at ? 'Отозвана ' + new Date(source.revoked_at).toLocaleString('ru-RU') : 'Действует'}</p><SourceAction frameId={id} id={source.id} revoked={!!source.revoked_at} archived={data.frame.state !== 'PUBLISHED'}/></article>)}{data.nextSource && <Link href={'/admin/frames/' + id + '?sourcesBefore=' + data.nextSource + '&eventsBefore=' + eb}>Следующие выдачи →</Link>}{sb > 0 && <Link href={'/admin/frames/' + id}>К последним выдачам</Link>}</section><section className="reader-panel"><h2>Журнал</h2><ol>{data.events.map(event => <li key={event.id}>{new Date(event.created_at).toLocaleString('ru-RU')} · {eventLabels[event.action] ?? event.action} · пользователь {event.target_user_id ?? '—'} · администратор {event.actor_user_id ?? 'система'} · {event.reason}</li>)}</ol>{data.nextEvent && <Link href={'/admin/frames/' + id + '?eventsBefore=' + data.nextEvent + '&sourcesBefore=' + sb}>Предыдущие события →</Link>}{eb > 0 && <Link href={'/admin/frames/' + id}>К последним событиям</Link>}</section></div>;
}
