import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {Archive, ArrowDown, ArrowUp, BookOpen, ChevronDown, ChevronRight, ClipboardList, Feather, FileText, FolderClosed, Layers3, MapPin, Plus, Search, StickyNote, X} from 'lucide-react';
import {IconButton,Readable} from './editor';
import {api,canon,docPath,endpoint,manuscriptKinds,ordered,states,type Doc,type Item,type Meta,type Project} from './model';

export function Dialog({title,children,onClose,wide=false}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return ()=>{dialog?.close();};},[]);
  return <dialog ref={ref} aria-label={title} className={wide?'dialog wide':'dialog'} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===ref.current)onClose();}}>
    <div className="dialog-inner"><div className="between dialogue-title"><h2>{title}</h2><IconButton label="Close dialog" onClick={onClose}><X/></IconButton></div>{children}</div>
  </dialog>;
}
export function Empty({title,children}:{title:string;children?:ReactNode}) {
  return <div className="empty"><Feather size={26}/><h3>{title}</h3>{children}</div>;
}

export function Outline({project,item,go,add,move}:{project:Project;item?:Item;go:(id:string)=>void;add:()=>void;move:(id:string,parent:string|null,before?:string)=>Promise<void>}) {
  const [closed,setClosed]=useState<Set<string>>(new Set());
  const [archives,setArchives]=useState(false);
  const [drag,setDrag]=useState('');
  function branch(parent:string|null,depth=0,archived=false):ReactNode {
    return (project.order[parent||'root']||[]).map(id=>{
      const row=project.nodes[id];
      if(!row||!manuscriptKinds.includes(row.kind)||(!archived&&row.archived))return null;
      const structural=['series','book','part','volume'].includes(row.kind);
      const group=structural || !!project.order[id]?.length;
      const Icon=row.kind==='book'?BookOpen:row.kind==='series'?Layers3:structural?FolderClosed:FileText;
      const isClosed=closed.has(id);
      const active=item?.id===id;
      return <div key={id}>
        <div className={'tree-row '+(active?'active ':'')+(structural?'tree-group':'')} style={{paddingInlineStart:Math.min(depth,6)*12+9}}
          draggable onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',id);setDrag(id);}} onDragEnd={()=>setDrag('')}
          onDragOver={e=>{if(drag&&drag!==id){e.preventDefault();e.dataTransfer.dropEffect='move';}}}
          onDrop={e=>{e.preventDefault();const source=e.dataTransfer.getData('text/plain');setDrag('');
            if(source&&project.nodes[source]&&source!==id)void move(source,structural?id:row.parent,structural?undefined:id);}}>
          {group?<button className="plain toggle" aria-label={(isClosed?'Expand ':'Collapse ')+row.title} onClick={()=>setClosed(old=>{const next=new Set(old);if(!next.delete(id))next.add(id);return next;})}>{isClosed?<ChevronRight/>:<ChevronDown/>}</button>:<span className="tree-gap"/>}
          <button className="plain tree-link" onClick={()=>go(id)} title={row.title}><Icon/><span>{row.title}</span></button>
        </div>
        {group&&!isClosed&&branch(id,depth+1,archived)}
      </div>;
    });
  }
  const archived=ordered(project).filter(n=>n.archived&&manuscriptKinds.includes(n.kind));
  return <aside className="outline">
    <div className="between outline-heading"><span>MANUSCRIPT</span><IconButton label="Add to manuscript" onClick={add}><Plus/></IconButton></div>
    <div className="tree">{branch(null)}</div>
    {archived.length>0&&<div className="archives"><button className="plain" onClick={()=>setArchives(!archives)}><Archive size={15}/> Archive <small>{archived.length}</small></button>
      {archives&&archived.map(n=><button className="plain archive-row" onClick={()=>go(n.id)} key={n.id}>{n.title}</button>)}</div>}
  </aside>;
}

function Field({label,children}:{label:string;children:ReactNode}) {return <label className="field">{label}{children}</label>;}
export function Inspector({item,project,patch,go,onClose}:{item:Item;project:Project;patch:(fields:Meta)=>Promise<void>;go:(id:string)=>void;onClose:()=>void}) {
  const [editing,setEditing]=useState(false);
  const [references,setReferences]=useState<{id:string;title:string;line:number;excerpt:string}[]>([]);
  const [error,setError]=useState('');
  const [related,setRelated]=useState<{item:Item;text:string}|null>(null);
  const outline=manuscriptKinds.includes(item.kind);
  const entry=item.kind==='entry';
  const event=item.kind==='event';
  const thread=item.kind==='thread';
  const task=item.kind==='task';
  const map=item.kind==='map';
  const people=Object.values(project.nodes).filter(n=>n.kind==='entry'&&n.meta.category==='Characters'&&!n.archived);
  const places=Object.values(project.nodes).filter(n=>n.kind==='entry'&&n.meta.category==='Places'&&!n.archived);
  const entries=Object.values(project.nodes).filter(n=>n.kind==='entry'&&!n.archived);
  const threads=Object.values(project.nodes).filter(n=>n.kind==='thread'&&!n.archived);
  const chips=(values:string[])=>values.map(id=>project.nodes[id]&&<button className="chip" key={id} onClick={()=>go(id)}>{project.nodes[id].title}</button>);
  const fields:Record<string,string>=item.meta.fields||{};
  useEffect(()=>{
    if(!entry) return;
    let active=true;
    void api<typeof references>(endpoint(project,'/backlinks/'+item.id)).then(data=>{if(active)setReferences(data);}).catch(()=>{});
    return ()=>{active=false;};
  },[project.id,item.id,entry]);
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const meta:Meta={};
    const listNames=['present','threads','participants'];
    for(const [key,value] of data) {
      if(key.startsWith('field:')) continue;
      if(listNames.includes(key)) meta[key]=data.getAll(key);
      else if(['goal','story_order','story_end','narrative_order','birth_order','death_order','scale'].includes(key))meta[key]=value===''?null:Number(value);
      else if(['aliases','tags'].includes(key))meta[key]=String(value).split(',').map(x=>x.trim()).filter(Boolean);
      else meta[key]=value;
    }
    for(const key of listNames)if(e.currentTarget.querySelector('[name="'+key+'"]')&&!data.has(key))meta[key]=[];
    if(entry)meta.fields={...fields,...Object.fromEntries([...data].filter(([key])=>key.startsWith('field:')).map(([key,v])=>[key.slice(6),v]))};
    try{setError('');await patch({meta});setEditing(false);}catch(error){setError((error as Error).message);}
  }
  const select=(label:string,name:string,nodes:Item[],multiple=false)=><Field label={label}><select name={name} multiple={multiple} defaultValue={item.meta[name]??(multiple?[]:'')}>
    {!multiple&&<option value="">Unassigned</option>}{nodes.map(node=><option value={node.id} key={node.id}>{node.title}</option>)}</select></Field>;
  const input=(label:string,name:string,type='text')=><Field label={label}><input name={name} type={type} defaultValue={item.meta[name]??''} step={type==='number'?'any':undefined}/></Field>;
  const area=(label:string,name:string)=><Field label={label}><textarea name={name} rows={3} defaultValue={item.meta[name]||''}/></Field>;
  const status=item.meta.status||(outline?'Outline':entry?'Unclassified':thread?'Open':'');
  return <aside className="inspector">
    <div className="between panel-heading"><h2>{outline?'Scene details':entry?'Entry details':item.kind[0].toUpperCase()+item.kind.slice(1)+' details'}</h2><IconButton label="Hide scene context" onClick={onClose}><X size={17}/></IconButton></div>
    {item.archived&&<div className="context-block"><span className="badge">Archived</span><button className="secondary" onClick={()=>void patch({archived:false})}>Restore item</button></div>}
    {!editing?<div className="inspector-content">
      {(outline||thread||entry)&&<div className="context-block status-line"><span>{entry?'Category':'Draft status'}</span><span className="badge"><i/>{entry?item.meta.category||'Uncategorized':status}</span></div>}
      {outline&&<div className="context-block context-grid">
        <span>Point of view</span><span>{item.meta.pov&&(project.nodes[item.meta.pov]?<button className="plain link" onClick={()=>go(item.meta.pov)}>{project.nodes[item.meta.pov].title}</button>:item.meta.pov)||'—'}</span>
        <span>Location</span><span>{item.meta.location&&project.nodes[item.meta.location]?<button className="plain link" onClick={()=>go(item.meta.location)}><MapPin size={13}/>{project.nodes[item.meta.location].title}</button>:'—'}</span>
        <span>Story date</span><span>{item.meta.date||'—'}</span>
        <span>Word goal</span><span>{item.meta.goal?.toLocaleString()||'—'}</span>
      </div>}
      {(outline||event)&&item.meta.synopsis&&<div className="context-block"><h3>Synopsis</h3><p>{item.meta.synopsis}</p></div>}
      {!!item.meta.present?.length&&<div className="context-block"><h3>Characters present</h3><div className="chips">{chips(item.meta.present)}</div></div>}
      {!!item.meta.threads?.length&&<div className="context-block"><h3>Plot threads</h3><div className="chips">{chips(item.meta.threads)}</div></div>}
      {entry&&<div className="context-block context-grid"><span>Canon</span><span>{item.meta.canon||'Unset'}</span>
        {item.meta.source&&<><span>Source</span><span>{item.meta.source}</span></>}
        {!!item.meta.aliases?.length&&<><span>Aliases</span><span>{item.meta.aliases.join(', ')}</span></>}
        {!!item.meta.tags?.length&&<><span>Tags</span><span>{item.meta.tags.join(', ')}</span></>}
        {Object.entries(fields).filter(([,v])=>v).map(([k,v])=><div key={k} className="context-pair"><span>{k}</span><span>{v}</span></div>)}
      </div>}
      {event&&<div className="context-block"><h3>Story date</h3><p>{item.meta.date||'Undated'} {item.meta.certainty&&'· '+item.meta.certainty}</p><div className="chips">{chips(item.meta.participants||[])}</div></div>}
      {task&&<div className="context-block"><label className="line"><input type="checkbox" checked={!!item.meta.done} onChange={e=>void patch({meta:{done:e.target.checked}})}/>Completed</label>
        {item.meta.linked&&project.nodes[item.meta.linked]&&<button onClick={()=>go(item.meta.linked)}>Open linked item</button>}</div>}
      {item.meta.notes&&<div className="context-block"><h3><StickyNote size={14}/>Editorial notes</h3><p>{item.meta.notes}</p></div>}
      {entry&&<div className="context-block"><h3>Backlinks</h3>{references.length?references.map((ref,i)=><button key={i} className="plain backref" onClick={()=>go(ref.id)}><b>{ref.title} · line {ref.line}</b><span>{ref.excerpt}</span></button>):<p className="muted">No references yet.</p>}</div>}
      {entry&&<div className="context-block"><h3>Relationships</h3>{project.relationships.filter(x=>x.from===item.id||x.to===item.id).map(edge=>{
        const target=project.nodes[edge.from===item.id?edge.to:edge.from];
        return target&&<button className="plain backref" key={edge.id} onClick={async()=>setRelated({item:target,text:(await api<Doc>(docPath(project,target.id))).text})}>{edge.type} · {target.title}</button>;
      })}{related&&<div className="snippet"><Readable project={project} text={related.text.slice(0,250)}/><button onClick={()=>go(related.item.id)}>Open {related.item.title}</button></div>}</div>}
      <div className="context-block"><button className="secondary full" onClick={()=>setEditing(true)}>Edit details</button></div>
    </div>:<form className="inspector-form" onSubmit={submit}>
      {outline&&<>
        <Field label="Draft status"><select name="status" defaultValue={item.meta.status||'Outline'}>{Array.from(new Set([...states,item.meta.status].filter(Boolean))).map(s=><option key={s}>{s}</option>)}</select></Field>
        {select('Point of view','pov',people)}{select('Location','location',places)}
        {input('Story date','date')}{input('Chronological position','story_order','number')}{input('Word goal','goal','number')}
        {area('Synopsis','synopsis')}{select('Characters present','present',people,true)}{select('Plot threads','threads',threads,true)}
        {input('Narrative purpose','purpose')}{input('Emotional tone','tone')}{area('Conflict and stakes','stakes')}
      </>}
      {entry&&<>
        <Field label="Category"><select name="category" defaultValue={item.meta.category}>{Object.keys(project.categories).map(k=><option key={k}>{k}</option>)}</select></Field>
        <Field label="Aliases, separated by commas"><input name="aliases" defaultValue={(item.meta.aliases||[]).join(', ')}/></Field>
        <Field label="Tags, separated by commas"><input name="tags" defaultValue={(item.meta.tags||[]).join(', ')}/></Field>
        {area('Short description','summary')}
        <Field label="Canon status"><select name="canon" defaultValue={item.meta.canon||''}><option value="">Unset</option>{canon.map(c=><option key={c}>{c}</option>)}</select></Field>
        {input('Canon source','source')}
        {item.meta.category==='Characters'&&<>{input('Birth position','birth_order','number')}{input('Death position','death_order','number')}</>}
        {Array.from(new Set([...(project.categories[item.meta.category]||[]),...Object.keys(fields)])).map(name=><Field key={name} label={name}><textarea name={'field:'+name} rows={2} defaultValue={fields[name]||''}/></Field>)}
      </>}
      {event&&<>
        {input('Calendar date or era','date')}{input('Actual order','story_order','number')}{input('Interval end','story_end','number')}{input('Reader order','narrative_order','number')}
        <Field label="Date certainty"><select name="certainty" defaultValue={item.meta.certainty||'Exact'}>{['Exact','Approximate','Uncertain','Legendary'].map(x=><option key={x}>{x}</option>)}</select></Field>
        {input('Parallel timeline','timeline')}{select('Participants','participants',entries,true)}
        {select('Manuscript reference','chapter',ordered(project).filter(n=>['chapter','scene'].includes(n.kind)&&!n.archived))}
      </>}
      {thread&&<Field label="Thread status"><select name="status" defaultValue={item.meta.status||'Open'}><option>Open</option><option>Resolved</option></select></Field>}
      {task&&select('Linked item','linked',ordered(project).filter(n=>n.id!==item.id&&!n.archived))}
      {map&&<>{input('Distance per map unit','scale','number')}{input('Unit name','unit')}</>}
      {area('Editorial notes','notes')}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <div className="line"><button className="primary" type="submit">Save details</button><button type="button" onClick={()=>setEditing(false)}>Cancel</button></div>
    </form>}
  </aside>;
}

export function NewItem({project,kind:preferred,parent,initialCategory,onClose,onCreate}:{
  project:Project;kind:string;parent:string|null;initialCategory?:string;onClose:()=>void;onCreate:(x:{title:string;kind:string;parent:string|null;text:string;meta:Meta})=>Promise<void>;
}) {
  const [kind,setKind]=useState(preferred);
  const [error,setError]=useState('');
  const [working,setWorking]=useState(false);
  const available=manuscriptKinds.includes(preferred)?manuscriptKinds:preferred==='note'||preferred==='task'?['note','task']:[preferred];
  return <Dialog title="Add to your universe" onClose={onClose}>
    <form className="form" onSubmit={async e=>{
      e.preventDefault();const data=new FormData(e.currentTarget);setWorking(true);
      const category=data.get('category');
      try{await onCreate({title:String(data.get('title')),kind,parent:String(data.get('parent')||'')||null,text:String(data.get('text')||''),meta:category?{category}:kind==='task'?{done:false}:kind==='note'?{inbox:true}:{}});onClose();}
      catch(error){setError((error as Error).message);setWorking(false);}
    }}>
      <Field label="Title"><input autoFocus required maxLength={200} name="title" placeholder="Give it a name"/></Field>
      {available.length>1&&<Field label="Type"><select value={kind} onChange={e=>setKind(e.target.value)}>{available.map(k=><option key={k}>{k}</option>)}</select></Field>}
      {manuscriptKinds.includes(kind)&&<Field label="Place inside"><select name="parent" defaultValue={parent||''}><option value="">Universe root</option>
        {ordered(project).filter(x=>manuscriptKinds.includes(x.kind)&&!x.archived).map(x=><option key={x.id} value={x.id}>{x.title} · {x.kind}</option>)}</select></Field>}
      {kind==='entry'&&<Field label="Category"><select name="category" defaultValue={initialCategory||'Characters'}>{Object.keys(project.categories).map(k=><option key={k}>{k}</option>)}</select></Field>}
      {!['series','book','part','volume','map'].includes(kind)&&<Field label="Markdown text"><textarea name="text" rows={4} placeholder="Optional"/></Field>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <div className="form-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={working}>Create {kind}</button></div>
    </form>
  </Dialog>;
}

export function MoveItem({project,item,onClose,onMove}:{project:Project;item:Item;onClose:()=>void;onMove:(parent:string|null,before?:string)=>Promise<void>}) {
  const [parent,setParent]=useState(item.parent||'');
  const [error,setError]=useState('');
  const sub=new Set([item.id]);
  for(const node of ordered(project))if(node.parent&&sub.has(node.parent))sub.add(node.id);
  return <Dialog title="Move item" onClose={onClose}><form className="form" onSubmit={async e=>{
    e.preventDefault();const data=new FormData(e.currentTarget);
    try{await onMove(parent||null,String(data.get('before')||'')||undefined);onClose();}catch(error){setError((error as Error).message);}
  }}>
    <Field label="Destination"><select value={parent} onChange={e=>setParent(e.target.value)}><option value="">Universe root</option>{ordered(project).filter(n=>!sub.has(n.id)&&!n.archived&&manuscriptKinds.includes(n.kind)).map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></Field>
    <Field label="Insert before"><select name="before" key={parent}><option value="">At the end</option>{(project.order[parent||'root']||[]).filter(id=>id!==item.id&&manuscriptKinds.includes(project.nodes[id].kind)).map(id=><option key={id} value={id}>{project.nodes[id].title}</option>)}</select></Field>
    {error&&<p className="form-error">{error}</p>}<div className="form-actions"><button className="primary">Move item</button></div>
  </form></Dialog>;
}

export function SearchDialog({project,onClose,go}:{project:Project;onClose:()=>void;go:(id:string,revision?:string)=>void}) {
  const [q,setQ]=useState('');
  const [history,setHistory]=useState(false);
  const [replace,setReplace]=useState(false);
  const [replacement,setReplacement]=useState('');
  const [results,setResults]=useState<{id:string;title:string;excerpt:string;revision?:string;label?:string}[]>([]);
  const [plan,setPlan]=useState<{id:string;title:string;count:number;before:string;after:string;version:string}[]|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!q.trim()){setResults([]);return;}
    let current=true;
    const timeout=setTimeout(()=>void api<typeof results>(endpoint(project,'/search?q='+encodeURIComponent(q)+'&history='+history)).then(x=>{if(current)setResults(x);}).catch(e=>{if(current)setError(e.message);}),220);
    return ()=>{current=false;clearTimeout(timeout);};
  },[q,history,project.id]);
  return <Dialog title="Search the universe" onClose={onClose} wide>
    <div className="form"><label className="search-field"><Search size={18}/><input autoFocus placeholder="Find a name, phrase or scene" value={q} aria-label="Search terms" onChange={e=>{setQ(e.target.value);setPlan(null);setError('');}}/></label>
      <div className="between"><label className="line"><input type="checkbox" checked={history} onChange={e=>setHistory(e.target.checked)}/>Include revisions</label><button onClick={()=>setReplace(!replace)}>{replace?'Close replace':'Replace in manuscript'}</button></div>
      {replace&&<div className="line"><input placeholder="Replacement text" value={replacement} onChange={e=>{setReplacement(e.target.value);setPlan(null);}}/><button disabled={!q} onClick={async()=>{try{setPlan(await api(endpoint(project,'/replacement'),'POST',{find:q,replacement}));}catch(e){setError((e as Error).message);}}}>Preview replacement</button></div>}
      {error&&<p className="form-error" role="alert">{error}</p>}
    </div>
    {plan?<div className="search-results">{plan.length===0&&<p className="muted">No manuscript matches.</p>}{plan.map(row=><details key={row.id}><summary>{row.title} · {row.count} replacements</summary><div className="compare"><pre>{row.before}</pre><pre>{row.after}</pre></div>
      <button className="primary" onClick={async()=>{try{await api(docPath(project,row.id),'PUT',{version:row.version,text:row.after,preserve:true});setPlan(plan.filter(x=>x.id!==row.id));}catch(e){setError((e as Error).message);}}}>Apply to {row.title}</button></details>)}</div>:
      <div className="search-results">{q&&!results.length&&<p className="muted">No matching text.</p>}{results.map((row,i)=><button key={i} className="plain result" onClick={()=>{go(row.id,row.revision);onClose();}}><strong>{row.title}{row.label&&' · '+row.label}</strong><small>{row.excerpt}</small></button>)}</div>}
  </Dialog>;
}

export function Dashboard({project,item,go,setPage,pulse}:{project:Project;item?:Item;go:(id:string)=>void;setPage:(v:string)=>void;pulse:number}) {
  const [summary,setSummary]=useState<{words:number;recent:{id:string;title:string;updated:number}[]}>({words:0,recent:[]});
  const [mins,setMins]=useState(15);
  const [ends,setEnds]=useState<number|null>(null);
  const [clock,setClock]=useState(Date.now());
  const tasks=ordered(project).filter(n=>n.kind==='task'&&!n.archived&&!n.meta.done);
  const chapters=ordered(project).filter(n=>n.kind==='chapter'&&!n.archived);
  useEffect(()=>{void api<typeof summary>(endpoint(project,'/summary')).then(setSummary).catch(()=>{});},[project.id,pulse]);
  useEffect(()=>{if(!ends)return;const timer=setInterval(()=>setClock(Date.now()),500);return ()=>clearInterval(timer);},[ends]);
  const remaining=ends===null?mins*60:Math.max(0,Math.ceil((ends-clock)/1000));
  return <div className="workspace dashboard">
    <div className="dashboard-hero"><span className="eyebrow">YOUR UNIVERSE</span><h1>{project.title}</h1>
      {item&&<button className="hero-cta" onClick={()=>go(item.id)}><Feather size={17}/> Continue writing <ChevronRight size={17}/></button>}
    </div>
    <div className="metric-row"><div><strong>{summary.words.toLocaleString()}</strong><span>Manuscript words</span></div><div><strong>{chapters.filter(x=>x.meta.status==='Final').length} / {chapters.length}</strong><span>Chapters complete</span></div><div><strong>{tasks.length}</strong><span>Open tasks</span></div></div>
    <div className="dash-grid">
      <section className="surface"><h2>Recent writing</h2>{summary.recent.length?summary.recent.map(row=><button className="plain result" key={row.id} onClick={()=>go(row.id)}><FileText size={16}/>{row.title}<small>{new Date(row.updated*1000).toLocaleDateString()}</small></button>):<p className="muted">Your latest documents will appear here.</p>}</section>
      <section className="surface"><h2>Writing timer</h2><div className="timer">{Math.floor(remaining/60).toString().padStart(2,'0')}:{(remaining%60).toString().padStart(2,'0')}</div>
        {ends===null?<div className="line"><label>Minutes <input className="short-input" type="number" min="1" max="180" value={mins} onChange={e=>setMins(+e.target.value)}/></label>
          <button className="primary" disabled={mins<1||mins>180} onClick={()=>{const now=Date.now();setClock(now);setEnds(now+mins*60000);}}>Start</button></div>:<button onClick={()=>setEnds(null)}>{remaining?'Reset':'New session'}</button>}
      </section>
      <section className="surface"><h2><ClipboardList size={19}/> Open tasks</h2>{tasks.map(task=><button className="plain result" key={task.id} onClick={()=>go(task.meta.linked||task.id)}>{task.title}</button>)}{!tasks.length&&<button onClick={()=>setPage('Workbench')}>Open workbench</button>}</section>
    </div>
  </div>;
}
