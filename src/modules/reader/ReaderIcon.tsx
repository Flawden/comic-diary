export function ReaderIcon({name}:{name:'plus'|'minus'|'fit'|'book'|'settings'|'grid'|'left'|'right'}){
 const paths={plus:'M12 5v14M5 12h14',minus:'M5 12h14',fit:'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',book:'M12 5v15M3 4h5a4 4 0 0 1 4 2 4 4 0 0 1 4-2h5v15h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3Z',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1Z',grid:'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z',left:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7'};
 return <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
