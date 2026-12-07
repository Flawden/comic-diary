export type Transform = { scale:number; x:number; y:number };
export function zoomAt(t:Transform, scale:number, x:number, y:number):Transform {
    const next=Math.max(.5,Math.min(5,scale)), ratio=next/t.scale;
    return {scale:next,x:x-(x-t.x)*ratio,y:y-(y-t.y)*ratio};
}
export function bound(t:Transform,w:number,h:number,vw:number,vh:number):Transform {
    const axis=(p:number,size:number,view:number)=>size<=view?(view-size)/2:Math.min(0,Math.max(view-size,p));
    return {...t,x:axis(t.x,w*t.scale,vw),y:axis(t.y,h*t.scale,vh)};
}

export type ViewSize={w:number;h:number};
/** Keep the same image point under the viewport center when chrome/orientation resizes. */
export function resizeAtCenter(t:Transform,oldBase:ViewSize,nextBase:ViewSize,oldView:ViewSize,nextView:ViewSize):Transform{
    if(oldBase.w<=0||oldBase.h<=0||oldView.w<=0||oldView.h<=0)return t;
    const x=(oldView.w/2-t.x)/(oldBase.w*t.scale),y=(oldView.h/2-t.y)/(oldBase.h*t.scale);
    return {...t,x:nextView.w/2-x*nextBase.w*t.scale,y:nextView.h/2-y*nextBase.h*t.scale};
}
