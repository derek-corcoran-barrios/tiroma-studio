// Android's WebView can intercept local requests but does not expose their bodies.
// Stage each body in private storage and send a single-use handle to the same app.
interface Android {
  begin():string;
  append(id:string, chunk:string):boolean;
  discard(id:string):void;
  save(id:string, filename:string):void;
  print():void;
}
declare global { interface Window { TiromaAndroid?:Android } }
export const android = window.TiromaAndroid;

async function stage(data:Blob) {
  const id=android!.begin();
  if(!id)throw new Error('Cannot create a temporary file. Check free space.');
  try {
    for(let start=0;start<data.size;start+=256*1024){
      const reader=new FileReader();
      const base64=await new Promise<string>((resolve,reject)=>{
        reader.onload=()=>resolve((reader.result as string).split(',')[1]);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(data.slice(start,start+256*1024));
      });
      if(!android!.append(id,base64))throw new Error('File too large or storage full.');
    }
    return id;
  }catch(error){android!.discard(id);throw error;}
}

export async function localFetch(path:string,init:RequestInit){
  if(!android||!init.body)return fetch(path,init);
  const req=new Request(path,init);
  const id=await stage(await req.blob());
  req.headers.set('X-Tiroma-Body',id);
  try{return await fetch(path,{method:req.method,headers:req.headers});}
  finally{android.discard(id);}
}

export async function saveAndroid(data:Blob,filename:string){
  android!.save(await stage(data),filename);
}
