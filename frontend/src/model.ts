import {android,localFetch,saveAndroid} from './mobile';
export type Meta = Record<string, any>;
export type Item = {id:string; title:string; kind:string; parent:string|null; archived:boolean; created:string; updated:string; meta:Meta};
export type Edge = {id:string; from:string; to:string; type:string; directed:boolean; start:number|null; end:number|null; book:string; culture:string};
export type Project = {id:string; title:string; nodes:Record<string,Item>; order:Record<string,string[]>; relationships:Edge[]; categories:Record<string,string[]>; reference_names?:Record<string,string>};
export type Summary = {id:string; title:string};
export type Doc = {text:string; version:string};
export type Revision = {id:string; date:string; label:string; version:string};
export const canon = ['Established canon','Provisional canon','Proposed idea','In-world belief or legend','Disputed history','Contradictory information','Abandoned concept'];
export const manuscriptKinds = ['series','book','part','volume','chapter','scene','section','draft'];
export const states = ['Outline','Draft','Revising','Final'];
export const count = (text:string) => (text.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu) || []).length;
export const endpoint = (p:Project, tail = '') => '/api/universes/' + p.id + tail;
export const docPath = (p:Project, id:string) => endpoint(p, '/nodes/' + id + '/text');
export function ordered(p:Project): Item[] {
  const result:Item[] = [];
  const stack = [...(p.order.root || [])].reverse();
  while (stack.length) {
    const id = stack.pop()!;
    if (p.nodes[id]) {
      result.push(p.nodes[id]);
      stack.push(...[...(p.order[id] || [])].reverse());
    }
  }
  return result;
}
export class ApiError extends Error {
  constructor(public status:number, public data:any) {
    super(typeof data.detail === 'string' ? data.detail : 'The request could not be completed.');
  }
}
export async function api<T = any>(path:string, method='GET', value?:unknown):Promise<T> {
  const response = await localFetch(path, {method, ...(value instanceof FormData ? {body:value} : value === undefined ? {} : {
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(value),
  })});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}
export async function download(path:string, settings:unknown, filename:string) {
  const response = await localFetch(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(settings)});
  if (!response.ok) throw new ApiError(response.status, await response.json());
  saveBlob(await response.blob(), filename);
}
export function saveBlob(blob:Blob, filename:string) {
  if(android){
    void saveAndroid(blob,filename).catch(error=>alert(error.message));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function store<T>(key:string, fallback:T):T {
  try { return JSON.parse(localStorage.getItem('tiroma:'+key) || 'null') ?? fallback; }
  catch { return fallback; }
}
export function remember(key:string, value:unknown) {
  try { if (value === undefined) localStorage.removeItem('tiroma:'+key); else localStorage.setItem('tiroma:'+key, JSON.stringify(value)); return true; }
  catch { return false; }
}
