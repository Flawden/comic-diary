import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/modules/auth/request-origin";
import { WholeError } from "./policy";
/** Eleven scenes with three image URLs need more than the auth payload's 4 KiB. */
export async function wholeJson(request:NextRequest) {
  if(!isSameOriginRequest(request))throw new WholeError(403,'forbidden_origin');
  if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw new WholeError(415,'unsupported_media_type');
  const declared=request.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>8192))throw new WholeError(413,'request_too_large');
  const reader=request.body?.getReader();if(!reader)throw new WholeError(400,'invalid_request');
  const chunks:Uint8Array[]=[];let total=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>8192){await reader.cancel();throw new WholeError(413,'request_too_large');}chunks.push(value);}}
  finally{reader.releaseLock();}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total))) as unknown;}
  catch{throw new WholeError(400,'invalid_request');}
}
