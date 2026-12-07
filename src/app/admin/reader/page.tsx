import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {getCurrentSession} from '@/modules/auth/request-identity';
import {hasPermission} from '@/modules/auth/permissions';
import {enabled} from '@/modules/reader/config';
import {pool} from '@/db';
export const dynamic='force-dynamic';
export default async function ReaderAdministration(){if(!enabled())notFound();const session=await getCurrentSession();if(!session)redirect('/login');if(!hasPermission(session.user.role,'EDIT_SHARED_CATALOG'))notFound();const works=(await pool.query("SELECT c.id,c.title FROM comics c JOIN comic_reading_settings s ON s.comic_id=c.id WHERE s.mode='WHOLE' AND (c.visibility='SHARED' OR c.owner_user_id=$1) ORDER BY c.title",[session.user.id])).rows;return <section className="reader-page"><h1>Страницы существующих произведений</h1><p>Управление страницами встроено в существующий каталог; цельные произведения перечислены ниже.</p><ul>{works.map(c=><li key={c.id}><Link href={`/admin/reader/${c.id}`}>{c.title} — страницы и редакции</Link></li>)}</ul><Link href="/admin/comics">Вернуться в каталог</Link></section>;}
