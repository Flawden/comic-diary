import type {ReactNode} from 'react';
/** Compatibility wrapper: presentation and canonical progress belong to WholeStory.
 * Internal destinations are now additive props, never a replacement card. */
export async function ReaderLink({children}:{comicId:number;viewerId:number|null;children:ReactNode}){return children;}
