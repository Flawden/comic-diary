'use client';
import {useState} from 'react';
import {AdminReader} from './AdminReader';
/** Lazily mounted inside the existing catalog editor; closing retains draft files. */
export function ReaderCatalogPanel({comicId,chapterId}:{comicId:number;chapterId?:number}){
 const [mounted,setMounted]=useState(false);
 return <details className="reader-catalog-panel" onToggle={e=>{if(e.currentTarget.open)setMounted(true);}}><summary>Страницы и редакции {chapterId?'главы':'произведения'}</summary>{mounted&&<AdminReader comicId={comicId} chapterId={chapterId}/>}</details>;
}
