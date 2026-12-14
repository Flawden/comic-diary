"use client";
import {useEffect,useState} from 'react';
import {useDesign} from '@/shared/theme/design-client';
import {periodAt,nextBoundary,periodSources,sources,type Visual,type Period} from './policy';
export function SiteDecoration({visuals}:{visuals:Visual[]}){const art=sources(visuals.find(v=>v.key==='site'));return art.desktop?<div className="site-decoration" aria-hidden="true"><picture><source media="(max-width:639px)" srcSet={art.mobile??art.desktop}/>{/* Owner-supplied managed decoration, independent of page content. */}<img src={art.desktop} alt=""/></picture></div>:null;}
export function CatalogAtmosphere({visuals}:{visuals:Visual[]}){
 const design=useDesign(),[period,setPeriod]=useState<Period|null>(null),[loaded,setLoaded]=useState(''),[previousImage,setPreviousImage]=useState('');
 useEffect(()=>{let timer:ReturnType<typeof setTimeout>;const update=()=>{clearTimeout(timer);const now=new Date();setPeriod(periodAt(now));timer=setTimeout(update,Math.min(nextBoundary(now)+30,60000));};update();window.addEventListener('focus',update);document.addEventListener('visibilitychange',update);return()=>{clearTimeout(timer);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update);};},[]);
 const custom=sources(visuals.find(v=>v.key==='catalog'));if(!custom.desktop&&design!=='classic')return null;
 const art=custom.desktop?custom:period?periodSources(period,visuals.find(v=>v.key===period)):null;
 const key=art?.desktop??'';
 return <span className="catalog-atmosphere" style={previousImage?{backgroundImage:`url("${previousImage}")`,backgroundSize:"cover",backgroundPosition:"center"}:undefined} aria-hidden="true" data-period={period??'pending'}>{art?.desktop&&<picture key={key}><source media="(max-width:639px)" srcSet={art.mobile??art.desktop}/><img alt="" ref={node=>{if(node&&!node.getAttribute('src'))node.src=art.desktop!;}} fetchPriority="high" onLoad={e=>{setPreviousImage(e.currentTarget.currentSrc);setLoaded(key);}} className={loaded===key?'is-loaded':''}/></picture>}</span>;
}
