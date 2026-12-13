import Link from "next/link";
import { getCurrentUser } from "@/modules/auth/request-identity";
import { getComics, getPublishedCatalogCategories } from "@/modules/comics/queries/get-comics";
import { getUserLibrary, type UserLibraryItem } from "@/modules/library/queries/get-user-library";
import { CoverImage } from "@/shared/components/media";
import { DesignIcon } from "@/shared/components/DesignIcon";

function ReadingShelf({ items, compact = false }: { items: UserLibraryItem[]; compact?: boolean }) {
  return <div className={compact ? "home-reading-list" : "home-reading-cards"}>
    {items.slice(0, 3).map(item => {
      const percent = item.wholeProgress?.percent ?? (item.progressCeiling ? Math.min(100, Math.round(item.currentChapter / item.progressCeiling * 100)) : null);
      const href = item.internalReading.resume?.href ?? `/comics/${item.slug}`;
      return <Link href={href} className="home-reading-item" key={item.comicId}>
        <CoverImage src={item.coverUrl} alt="" fallback="" className="home-reading-cover" />
        <div><strong>{item.title}</strong><small>{item.wholeProgress ? `${item.wholeProgress.pages} из ${item.wholeProgress.totalPages} стр.` : `Прочитано глав: ${item.currentChapter}`}</small>
          {percent !== null && <progress value={percent} max={100} aria-label={`Прогресс: ${item.title}`} />}
        </div><span className="home-play"><DesignIcon name="play" /></span>
      </Link>;
    })}
  </div>;
}

export default async function HomePage() {
  const [user, comics, categories] = await Promise.all([getCurrentUser(), getComics({ sort: "UPDATED_DESC" }), getPublishedCatalogCategories()]);
  const library = user ? await getUserLibrary(user.id) : [];
  const reading = library.filter(item => item.status === "READING" && item.publicationStatus === "PUBLISHED");
  const featured = comics[0];

  return <div className="discovery-home">
    <div className="home-main">
      <section className="home-feature" aria-labelledby="home-feature-title">
        <div className="home-feature-art" aria-hidden="true" />
        {featured && <Link href={`/comics/${featured.slug}`} className="home-feature-cover" tabIndex={-1} aria-hidden="true"><CoverImage src={featured.coverUrl} alt="" fallback={featured.title} /></Link>}
        <div className="home-feature-copy">
          <p className="design-eyebrow"><DesignIcon name="leaf" /> Белый Дракон · Чайная историй</p>
          <h1 id="home-feature-title">{featured?.title ?? "У каждой истории есть своё место"}</h1>
          <p className="home-feature-tag">{featured?.categoryName ?? "Добро пожаловать в Dracoteka"}</p>
          <p className="home-feature-description">{featured?.description || "Налейте чаю и откройте новую историю. Любимые произведения, главы и ваше место в книге — всегда рядом."}</p>
          <div className="home-feature-actions">
            <Link className="design-button primary" href={featured ? `/comics/${featured.slug}` : "/catalog"}><DesignIcon name="book" />{featured ? "Открыть историю" : "В каталог"}<DesignIcon name="arrow" /></Link>
            <Link className="design-button" href="/library"><DesignIcon name="bookmark" />Моя библиотека</Link>
          </div>
        </div>
        <span className="home-feature-signature" aria-hidden="true">Новая история начинается здесь</span>
      </section>

      {reading.length > 0 && <section className="home-section" aria-labelledby="home-continue-title">
        <div className="home-section-heading"><h2 id="home-continue-title"><DesignIcon name="book" />Продолжить чтение</h2><Link href="/library?status=READING">Всё на полке <DesignIcon name="arrow" /></Link></div>
        <ReadingShelf items={reading} />
      </section>}

      <section className="home-section" aria-labelledby="home-shelf-title">
        <div className="home-section-heading"><div><p className="design-eyebrow">Выберите настроение</p><h2 id="home-shelf-title">На полках нашей чайной</h2></div><Link href="/catalog">Весь каталог <DesignIcon name="arrow" /></Link></div>
        {comics.length ? <div className="home-book-grid">{comics.slice(0, 6).map(comic => <article className="home-book" key={comic.id}>
          <Link href={`/comics/${comic.slug}`} className="home-book-link">
            <CoverImage src={comic.coverUrl} alt={`Обложка: ${comic.title}`} fallback={comic.title} className="home-book-cover" />
            <div className="home-book-copy"><span>{comic.categoryName}</span><h3>{comic.title}</h3><p>{comic.readingMode === "WHOLE" ? `${comic.wholeTotal ?? 0} страниц · цельное произведение` : "Главы и истории"}</p><span className="home-book-open">Открыть <DesignIcon name="arrow" /></span></div>
          </Link>
        </article>)}</div> : <div className="design-empty"><DesignIcon name="book" /><h3>На полках скоро появятся истории</h3><p>Опубликованные произведения появятся здесь.</p></div>}
      </section>

      {categories.length > 0 && <section className="home-section" aria-labelledby="home-categories-title">
        <div className="home-section-heading"><h2 id="home-categories-title"><DesignIcon name="leaf" />Найдите свою историю</h2><Link href="/catalog">Все произведения <DesignIcon name="arrow" /></Link></div>
        <div className="home-category-grid">{categories.slice(0, 4).map((category, i) => <Link key={category.id} className={`home-category home-category-${i % 3}`} href={`/catalog?category=${encodeURIComponent(category.slug)}`}><span className="design-eyebrow">Полка Dracoteka</span><h3>{category.name}</h3><span>Открыть произведения <DesignIcon name="arrow" /></span></Link>)}</div>
      </section>}
    </div>

    <aside className="home-aside" aria-label="Ваше чтение и чайная">
      <div className="home-tea-art"><span>Белый Дракон</span><p>Налейте чаю.<br />История найдётся.</p></div>
      <section className="design-panel"><div className="home-section-heading"><h2><DesignIcon name="book" />Моё чтение</h2><Link href="/library" aria-label="Вся библиотека"><DesignIcon name="arrow" /></Link></div>
        {reading.length ? <ReadingShelf items={reading} compact /> : <div className="home-aside-empty"><p>{user ? "Добавьте историю в библиотеку — продолжение будет ждать вас здесь." : "Войдите, чтобы сохранять место в истории и продолжать с любого устройства."}</p><Link className="design-text-link" href={user ? "/catalog" : "/login?next=%2F"}>{user ? "Найти историю" : "Войти в чайную"} <DesignIcon name="arrow" /></Link></div>}
      </section>
      <section className="design-panel home-aside-updates"><h2><DesignIcon name="clock" />Обновления</h2><p>Новые главы произведений из вашей библиотеки — в одном месте.</p><Link className="design-text-link" href="/updates">Посмотреть обновления <DesignIcon name="arrow" /></Link></section>
      <Link href="/catalog?sort=UPDATED_DESC" className="home-invitation"><span className="design-eyebrow">Задержитесь на чашку чая</span><h2>Истории,<br />в которые хочется<br />возвращаться</h2><span>Недавно обновлённые <DesignIcon name="arrow" /></span></Link>
    </aside>
  </div>;
}
