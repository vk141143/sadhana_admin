import { supabase, supabaseAnonKey, supabaseUrl } from './supabaseClient';
import { validateMedia } from './pravachanaluModel';
export async function pravachanaluRequest(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke('pravachanalu-admin',{body});
  if(error) {
    let message = error.message;
    try { message=(await error.context.json()).error || message; } catch { /* Network failure has no JSON response. */ }
    throw new Error(message);
  }
  if(data?.error) throw new Error(data.error);
  return data;
}
export async function uploadPravachanaMedia(file: File, kind: 'audio'|'image', context: {category_id?:string;speaker_id?:string;maxAudioBytes:number}, progress: (percent:number)=>void) {
  validateMedia(file.name,file.type,file.size,kind,context.maxAudioBytes);
  const {upload}=await pravachanaluRequest({action:'init-upload',id:crypto.randomUUID(),kind,filename:file.name,contentType:file.type,size:file.size,...context});
  const {data:{session}}=await supabase.auth.getSession(); if(!session) throw new Error('Sign in to upload.');
  return new Promise<any>((resolve,reject)=>{
    const xhr=new XMLHttpRequest(); xhr.open('POST',`${supabaseUrl}/functions/v1/pravachanalu-admin?upload=${upload.id}`);
    xhr.setRequestHeader('Authorization',`Bearer ${session.access_token}`);xhr.setRequestHeader('apikey',supabaseAnonKey);xhr.setRequestHeader('Content-Type',file.type);
    xhr.timeout=180000; xhr.upload.onprogress=e=>{if(e.lengthComputable)progress(Math.min(95,Math.round(e.loaded/e.total*95)));};
    xhr.onerror=()=>reject(new Error('Upload connection failed. Select the file again to retry.'));
    xhr.ontimeout=()=>reject(new Error('Upload timed out. Select the file again to retry.'));
    xhr.onabort=()=>reject(new Error('Upload cancelled.'));
    xhr.onload=()=>{try{const result=JSON.parse(xhr.responseText);if(xhr.status<200||xhr.status>=300)throw new Error(result.error||'Upload failed.');progress(100);resolve(result.upload);}catch(error){reject(error);}};
    progress(0);xhr.send(file);
  });
}
