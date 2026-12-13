import Link from 'next/link';
import {redirect} from 'next/navigation';
import {getAdminWorkspaceAccess} from '@/modules/admin-ui/admin-page-access';
import {invitationActor} from '@/modules/auth/beta-invitation-http';
import {adminAchievements,achievementsEnabled} from '@/modules/achievements/service';
import {AchievementManager} from '@/modules/achievements/AchievementManager';
export const dynamic='force-dynamic';
export default async function AchievementsPage(){const access=await getAdminWorkspaceAccess();if(!access.currentUser)redirect('/login?next=%2Fadmin%2Fachievements');if(access.currentUser.role!=='ADMIN')return <div><h1>Доступ запрещён</h1><Link href="/catalog">В каталог</Link></div>;return <div className="achievement-page"><header className="personal-hero"><div><p className="design-eyebrow">Студия Dracoteka</p><h1>Конструктор достижений</h1><p>Награды, которые сопровождают читателя в его истории.</p></div></header>{achievementsEnabled()?<AchievementManager initial={JSON.parse(JSON.stringify(await adminAchievements(await invitationActor())))}/>:<p>Конструктор пока не включён в этой среде.</p>}</div>;}
