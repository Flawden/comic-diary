export type Transform = { scale:number; x:number; y:number };
export function zoomAt(t:Transform, scale:number, x:number, y:number):Transform {
    const next=Math.max(.5,Math.min(5,scale)), ratio=next/t.scale;
    return {scale:next,x:x-(x-t.x)*ratio,y:y-(y-t.y)*ratio};
}
export function bound(t:Transform,w:number,h:number,vw:number,vh:number):Transform {
    const axis=(p:number,size:number,view:number)=>size<=view?(view-size)/2:Math.min(0,Math.max(view-size,p));
    return {...t,x:axis(t.x,w*t.scale,vw),y:axis(t.y,h*t.scale,vh)};
}
