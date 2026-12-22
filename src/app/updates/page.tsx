import Link from "next/link";
import { CoverImage } from "@/shared/components/media";
import { DesignIcon } from "@/shared/components/DesignIcon";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/request-identity";
import { getReadingUpdates, parseUpdatesOptions } from "@/modules/library/queries/get-reading-updates";
import { ReadingUpdatesList } from "@/modules/library/components/ReadingUpdatesList";
import { Button } from "@/shared/components/ui";
import { ResponsiveFilterPanel } from "@/shared/components/ResponsiveFilterPanel";

export const dynamic = "force-dynamic";
export default async function UpdatesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=%2Fupdates");
  const options = parseUpdatesOptions(await searchParams);
  const result = await getReadingUpdates(user.id, options);
  const href = (page: number) => `/updates?${new URLSearchParams({ q: options.q, kind: options.kind, status: options.status, page: String(page) })}`;
  const control = "mt-2 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-2 text-sm";
  return <div className="reader-page updates-page fantasy-updates personal-updates">
    <header className="reader-heading personal-hero"><div><p className="reader-eyebrow">На вашей полке</p><h1><DesignIcon name="leaf" />Обновления</h1><p>Непрочитанные главы и новые редакции отслеживаемых историй — в одном месте.</p></div><Link href="/library" className="tea-outline">Моя библиотека →</Link></header>
    <div className="personal-layout"><div className="personal-main">
    <nav className="personal-tabs" aria-label="Разделы обновлений">{([['ALL','Все обновления'],['MAIN','Основные главы'],['SPECIAL','Спецвыпуски'],['UPDATED','Новые редакции']] as const).map(([kind,label])=><Link key={kind} aria-current={options.kind===kind?'page':undefined} href={`/updates?${new URLSearchParams({q:options.q,status:options.status,kind})}`}>{label}</Link>)}</nav>
    <ResponsiveFilterPanel label="Поиск и фильтры" initiallyExpanded={Boolean(options.q)} className="updates-mobile-filter-panel">
    <form key={`${options.q}:${options.status}:${options.kind}`} action="/updates" className="updates-filters">
      <label className="text-sm updates-search">Поиск по названию<input name="q" type="search" maxLength={160} defaultValue={options.q} placeholder="Название истории" className={control} /></label>
      <label className="text-sm">Мой статус<select name="status" defaultValue={options.status} className={control}>
        <option value="READING">Читаю</option><option value="ALL">Все статусы</option><option value="WANT_TO_READ">В планах</option><option value="ON_HOLD">На паузе</option><option value="COMPLETED">Прочитано</option></select></label>
      <label className="text-sm">Главы<select name="kind" defaultValue={options.kind} className={control}>
        <option value="MAIN">Основные</option><option value="SPECIAL">Спецвыпуски</option><option value="UPDATED">Обновлённые редакции</option><option value="ALL">Все главы</option></select></label>
      <Button type="submit">Применить</Button><Link href="/updates" className="inline-flex min-h-11 items-center justify-center text-sm text-[var(--text-accent)]">Сбросить фильтры</Link>
    </form>
    </ResponsiveFilterPanel>
    {result.missingCount > 0 ? <p className="mt-4 text-sm text-[var(--text-secondary)]">У {result.missingCount} тайтлов выбранного статуса список глав ещё не заполнен. Их числовой прогресс доступен в <Link href="/library" className="underline">библиотеке</Link>.</p> : null}
    <p className="updates-count">Историй с непрочитанными главами: {result.total}{options.page > 1 ? ` · страница ${options.page}` : ""}</p>
    <p className="updates-hint">Показаны только вышедшие непрочитанные главы. Разверните историю, чтобы прочитать или отметить главу прямо здесь; запланированные пока не отображаются. Статус «Прочитано» не отключает отслеживание.</p>
    <ReadingUpdatesList key={`${options.kind}:${options.status}:${options.q}:${options.page}`} titles={result.titles} kind={options.kind} readerId={user.id} />
    {result.titles.length === 0 ? <section className="updates-empty mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <h2 className="text-xl font-bold">{options.page > 1 ? "На этой странице нет тайтлов" : options.q ? "По запросу ничего не найдено" : result.libraryCount === 0 ? "Пока нет отслеживаемых историй" : "Здесь пока нет новых глав"}</h2>
      <p className="mt-2 text-[var(--text-secondary)]">{result.missingCount ? "Часть реестров ещё не заполнена, поэтому отсутствие записей здесь не означает, что прочитано всё." : "Попробуйте другие фильтры или включите обновления у нужной истории в библиотеке."}</p>
      <Link href="/library" className="mt-3 inline-flex min-h-11 items-center text-[var(--text-accent)]">Открыть библиотеку →</Link>
    </section> : null}
    <nav aria-label="Страницы обновлений" className="updates-pagination mt-6 flex justify-between gap-3">
      {options.page > 1 ? <Link href={href(options.page - 1)} className="inline-flex min-h-11 items-center text-[var(--text-accent)]">← Назад</Link> : <span />}
      {options.page * 20 < result.total ? <Link href={href(options.page + 1)} className="inline-flex min-h-11 items-center text-[var(--text-accent)]">Дальше →</Link> : null}
    </nav>
    </div><aside className="personal-aside" aria-label="Сводка обновлений">
      <section className="personal-panel"><h2><DesignIcon name="book" />Ждут продолжения</h2><div className="personal-metrics"><div><strong>{result.total}</strong><span>Историй по фильтру</span></div><div><strong>{result.libraryCount}</strong><span>Отслеживается</span></div></div><p>Главы остаются здесь, пока вы их не прочитаете. Запланированные главы не включены.</p></section>
      <section className="personal-panel"><h2><DesignIcon name="bookmark" />На этой странице</h2><div className="personal-update-counts"><p><span>Основные главы</span><strong>{result.titles.reduce((n,item)=>n+item.mainCount,0)}</strong></p><p><span>Спецвыпуски</span><strong>{result.titles.reduce((n,item)=>n+item.specialCount,0)}</strong></p><p><span>Обновлённые редакции</span><strong>{result.titles.reduce((n,item)=>n+item.updatedCount,0)}</strong></p></div></section>
      <section className="personal-panel"><h2><DesignIcon name="leaf" />Ваши истории</h2><div className="personal-title-list">{result.titles.slice(0,5).map(item=><Link href={`/comics/${item.slug}`} key={item.comicId}><CoverImage src={item.coverUrl} alt="" fallback="" /><span>{item.title}<small>{item.mainCount+item.specialCount} непрочитанных глав</small></span><DesignIcon name="arrow" /></Link>)}</div>{!result.titles.length&&<p>Попробуйте другой фильтр или найдите новую историю.</p>}<Link className="design-text-link" href="/library">Настроить отслеживание →</Link></section>
    </aside></div>
  </div>;
}
