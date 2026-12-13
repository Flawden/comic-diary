"use client";
import Link from 'next/link';
import {useNotes} from './use-notes';
import type {TeahouseNote} from './policy';
import {DesignIcon} from '@/shared/components/DesignIcon';
export function TeaNotesCard({notes,serverNow}:{notes:TeahouseNote[];serverNow:number}){
 const {note,index,total}=useNotes(notes,serverNow);
 return <section className="personal-panel tea-notes-card" aria-label="Записки чайной"><h2><DesignIcon name="tea" />Записки чайной</h2>{note?<><small>Записка {index+1} из {total}</small><h3>{note.title}</h3><p className="teahouse-note-body">{note.body}</p></>:<p>Пока на столике нет новых записок. Загляните за чашкой чая чуть позже.</p>}<Link className="design-text-link" href="/teahouse">В чайную →</Link></section>;
}
