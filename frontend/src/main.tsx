import {useCallback,useEffect,useRef,useState,type ChangeEvent,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {
  Archive, ArrowDownToLine, ArrowRight, BookOpen, CalendarRange, ChevronDown, ChevronRight, CircleCheck,
  CloudUpload, Copy, Feather, FileText, FileUp, FolderInput, Globe2, History, LayoutDashboard, LibraryBig, ListTree,
  Map, Menu, Moon, MoreHorizontal, Network, PanelLeft, PanelRight, Plus, Search, Settings2, StickyNote, Sun, UsersRound, X,
} from 'lucide-react';
import '@fontsource-variable/dm-sans';
import '@fontsource/fraunces/400.css';
import '@fontsource/fraunces/500.css';
import './style.css';
import {android} from './mobile';
import {DriveDialog} from './drive';
import {Dialog,Dashboard,Empty,Inspector,MoveItem,NewItem,Outline,SearchDialog} from './components';
import {IconButton,Writer} from './editor';
import {api,count,endpoint,manuscriptKinds,ordered,remember,store,type Item,type Meta,type Project,type Summary} from './model';
import {Collection,Maps,Plot,Relationships,Timeline,Workspace} from './workspaces';
import {ExportWorkspace,RevisionWorkspace,Settings} from './publish';

const navigation = [
  ['Dashboard',LayoutDashboard],['Manuscript',BookOpen],['Encyclopedia',LibraryBig],['Characters',UsersRound],['Maps',Map],
  ['Timeline',CalendarRange],['Plot',ListTree],['Relationships',Network],['Workbench',StickyNote],['Revision',History],
  ['Export',ArrowDownToLine],['Settings',Settings2],
] as const;
type Page=(typeof navigation)[number][0];

function Logo(){return <div className="brand"><div className="brand-mark"><Feather size={22} strokeWidth={1.6}/></div><div><strong>Tiróma</strong><small>STUDIO</small></div></div>;}

function ImportDialog({onClose,onImport}:{onClose:()=>void;onImport:(project:Project,messages:string[])=>void}) {
  const [picked,setPicked]=useState<File[]>([]);
  const [folder,setFolder]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const files=useRef<HTMLInputElement>(null);
  const directory=useRef<HTMLInputElement>(null);
  function choose(event:ChangeEvent<HTMLInputElement>,isFolder:boolean) {
    setPicked(Array.from(event.target.files||[]));setFolder(isFolder);setError('');event.target.value='';
  }
  return <Dialog title="Import a project" onClose={()=>{if(!busy)onClose();}}>
    <form className="form" onSubmit={async e=>{
      e.preventDefault();setError('');setBusy(true);
      const data=new FormData();
      for(const file of picked){data.append('files',file);if(folder)data.append('paths',file.webkitRelativePath||file.name);}
      const title=new FormData(e.currentTarget).get('title');if(title)data.append('title',title);
      try{const response=await api<{project:Project;messages:string[]}>('/api/import','POST',data);onImport(response.project,response.messages);}
      catch(error){setError((error as Error).message);setBusy(false);}
    }}>
      <p>Bring an InkSpine project folder or archive, a Tiróma backup, or Markdown documents into a new universe.</p>
      <input type="file" ref={files} hidden multiple accept=".inkspine,.tiroma,.zip,.md,.markdown,.txt,.docx,.epub,.html,.htm,.csv,.json" onChange={e=>choose(e,false)}/>
      <input type="file" ref={directory} hidden {...({webkitdirectory:''} as object)} multiple onChange={e=>choose(e,true)}/>
      <div className="import-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{
        e.preventDefault();if(!busy){setPicked(Array.from(e.dataTransfer.files));setFolder(false);}
      }}><FileUp size={26}/><strong>{picked.length===1?picked[0].name:picked.length?picked.length+' files selected':'Drop an archive or document'}</strong>
        <div className="line"><button type="button" disabled={busy} onClick={()=>files.current?.click()}>Choose files</button>{!android&&<button type="button" disabled={busy} onClick={()=>directory.current?.click()}>Choose folder</button>}</div>
      </div>
      <label className="field">Universe name <input name="title" placeholder="Use the project’s name" maxLength={200}/></label>
      {error&&<p role="alert" className="form-error">{error}</p>}
      <div className="form-actions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={!picked.length||busy}>{busy?'Importing…':'Import project'}</button></div>
    </form>
  </Dialog>;
}

function App(){
  const [project,setProject]=useState<Project|null>(null);
  const [universes,setUniverses]=useState<Summary[]>([]);
  const [page,setPage]=useState<Page>('Manuscript');
  const [selected,setSelected]=useState('');
  const [lastManuscript,setLastManuscript]=useState('');
  const [theme,setTheme]=useState(store('theme','parchment'));
  const [context,setContext]=useState(true);
  const [sidebar,setSidebar]=useState(false);
  const [mobileOutline,setMobileOutline]=useState(false);
  const [focus,setFocus]=useState(false);
  const [search,setSearch]=useState(false);
  const [drive,setDrive]=useState(false);
  const [importing,setImporting]=useState(false);
  const [newUniverse,setNewUniverse]=useState(false);
  const [newItem,setNewItem]=useState<{kind:string;parent:string|null;category?:string}|null>(null);
  const [moveItem,setMoveItem]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [revision,setRevision]=useState<string|undefined>();
  const [pulse,setPulse]=useState(0);
  const [loading,setLoading]=useState(true);
  const [outlineVisible,setOutlineVisible]=useState(true);
  const [mobileContext,setMobileContext]=useState(false);
  const current=useRef<Project|null>(null);
  current.current=project;
  const item=project?.nodes[selected];
  const manuscript=project?.nodes[lastManuscript];
  const pageFor=(n:Item):Page=>manuscriptKinds.includes(n.kind)?'Manuscript':n.kind==='entry'?'Encyclopedia':n.kind==='event'?'Timeline':n.kind==='thread'?'Plot':n.kind==='map'?'Maps':'Workbench';
  function activate(next:Project) {
    setProject(next);remember('universe',next.id);setFocus(false);setSidebar(false);
    const all=ordered(next);
    const fallback=all.find(n=>n.kind==='chapter'&&!n.archived)||all.find(n=>manuscriptKinds.includes(n.kind)&&!n.archived);
    const saved=next.nodes[store('last:'+next.id,'')];
    const resume=saved&&!saved.archived?saved:fallback;
    setLastManuscript(resume?.id||'');setSelected(resume?.id||'');setPage(resume?'Manuscript':'Dashboard');
  }
  async function list(){
    const available=await api<Summary[]>('/api/universes');setUniverses(available);return available;
  }
  useEffect(()=>{
    async function init(){
      try{
        const available=await list();
        const key=store('universe','');
        const next=available.find(x=>x.id===key)||available[0];
        if(next)activate(await api<Project>('/api/universes/'+next.id));
      }catch(error){setError((error as Error).message);}finally{setLoading(false);}
    }
    void init();
  },[]);
  useEffect(()=>{
    document.documentElement.dataset.theme=theme;
    remember('theme',theme);
    if(theme==='light'||theme==='parchment')remember('day-theme',theme);
  },[theme]);
  function toggleNightMode(){
    const dayTheme=store<string>('day-theme','parchment');
    setTheme(theme==='dark'?(dayTheme==='light'?'light':'parchment'):'dark');
  }
  useEffect(()=>{
    function keyboard(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(x=>!x);}
      if(e.key==='Escape'){setFocus(false);setSidebar(false);setMobileContext(false);}
    }
    document.addEventListener('keydown',keyboard);return()=>document.removeEventListener('keydown',keyboard);
  },[]);
  const refresh=useCallback(async()=>{
    const active=current.current;
    if(!active)return;
    const updated=await api<Project>(endpoint(active));
    if(current.current?.id===updated.id){current.current=updated;setProject(updated);}
  },[]);
  const go=useCallback((id:string,version?:string)=>{
    const active=current.current;
    const target=active?.nodes[id];
    if(!active||!target)return;
    setSelected(id);setFocus(false);setSidebar(false);setMobileContext(false);setMobileOutline(false);
    if(version){setRevision(version);setPage('Revision');return;}
    setRevision(undefined);
    setPage(pageFor(target));
    if(manuscriptKinds.includes(target.kind)){setLastManuscript(id);remember('last:'+active.id,id);}
  },[]);
  function navigate(next:Page){
    setFocus(false);setSidebar(false);setMobileOutline(false);setMobileContext(false);
    if(next==='Manuscript')setSelected(lastManuscript);
    else if(next!=='Revision'&&next!=='Export')setSelected('');
    if(next==='Revision')setRevision(undefined);
    setPage(next);
  }
  function report(error:unknown){setError(error instanceof Error?error.message:String(error));}
  async function patch(id:string,fields:Meta){
    const active=current.current;if(!active)return;
    await api(endpoint(active,'/nodes/'+id),'PATCH',fields);
    await refresh();
  }
  async function move(id:string,parent:string|null,before?:string){
    await patch(id,{parent,before:before||null});
  }
  async function create(item:{title:string;kind:string;parent:string|null;text:string;meta:Meta}) {
    const active=current.current;if(!active)return;
    const node=await api<Item>(endpoint(active,'/nodes'),'POST',item);
    const next=await api<Project>(endpoint(active));
    current.current=next;setProject(next);go(node.id);
  }
  function beginAdd(kind='chapter',category?:string){
    const parent=kind==='scene'&&item?.kind==='chapter'?item.id:
      item&&['series','book','part','volume'].includes(item.kind)?item.id:
      manuscript?.parent||null;
    setNewItem({kind,parent,category});
  }
  function openProject(next:Project,messages:string[]=[]){
    activate(next);setImporting(false);setNewUniverse(false);void list().catch(report);
    setNotice(messages[0]||'Opened '+next.title+'.');
  }
  const inWriter=!!(project&&item&&(
    page==='Manuscript'&&manuscriptKinds.includes(item.kind)||
    ['Encyclopedia','Workbench','Timeline','Plot'].includes(page)&&pageFor(item)===page
  ));
  const chain:Item[]=[];
  if(project&&item){
    let parent=item.parent;
    while(parent){const found=project.nodes[parent];if(!found)break;if(found.kind!=='series')chain.unshift(found);parent=found.parent;}
  }
  const nav = <nav aria-label="Studio"><p className="nav-heading">WORKSPACE</p>{navigation.map(([label,Icon])=><button type="button" key={label} className={'nav-link '+(page===label?'selected':'')} onClick={()=>navigate(label)} aria-label={label} aria-current={page===label?'page':undefined}><Icon size={17} strokeWidth={1.75}/><span>{label}</span></button>)}</nav>;

  let content:ReactNode;
  if(!project)content=loading?<Empty title="Opening Tiróma Studio"/>:<Workspace title="Your universes"><Empty title="Begin with a universe"><div className="line"><button className="primary" onClick={()=>setNewUniverse(true)}><Plus size={16}/>New universe</button><button onClick={()=>setImporting(true)}><FileUp size={16}/>Import project</button></div></Empty></Workspace>;
  else if(inWriter&&item)content=<Writer key={project.id+':'+item.id} project={project} item={item} go={go}
    focus={focus} setFocus={setFocus} context={context} toggleContext={()=>{
      if(matchMedia('(max-width: 1180px)').matches)setMobileContext(x=>!x);
      else setContext(x=>!x);
    }} onSaved={()=>setPulse(x=>x+1)} onRename={title=>void patch(item.id,{title}).catch(report)}
    onDescribe={summary=>patch(item.id,{meta:{summary}})}
    actions={<details className="document-actions"><summary className="icon-button" aria-label="Document actions"><MoreHorizontal size={19}/></summary><div className="popover">
      {page!=='Manuscript'&&<button className="plain result" onClick={()=>navigate(page)}><ChevronRight size={15}/>Back to {page.toLowerCase()}</button>}
      <button className="plain result" onClick={()=>{setRevision(undefined);setPage('Revision');}}><History size={15}/>Version history</button>
      <button className="plain result" onClick={()=>{setPage('Export');}}><ArrowDownToLine size={15}/>Export</button>
      {manuscriptKinds.includes(item.kind)&&<button className="plain result" onClick={()=>setMoveItem(true)}><FolderInput size={15}/>Move to…</button>}
      <button className="plain result" onClick={async()=>{try{const clone=await api<Item>(endpoint(project,'/nodes/'+item.id+'/duplicate'),'POST');const next=await api<Project>(endpoint(project));current.current=next;setProject(next);go(clone.id);}catch(error){report(error);}}}><Copy size={15}/>Duplicate</button>
      {item.kind==='note'&&['entry','event','chapter','scene'].map(kind=><button className="plain result" key={kind} onClick={async()=>{
        try{await patch(item.id,{kind,...(kind==='entry'?{meta:{category:'Historical events'}}:{})});go(item.id);}catch(error){report(error);}
      }}>Promote to {kind}</button>)}
      <button className="plain result" onClick={()=>void patch(item.id,{archived:!item.archived}).catch(report)}><Archive size={15}/>{item.archived?'Restore item':'Archive item'}</button>
    </div></details>}/>;
  else switch(page){
    case 'Dashboard':content=<Dashboard project={project} item={manuscript} go={go} setPage={label=>navigate(label as Page)} pulse={pulse}/>;break;
    case 'Manuscript':content=<Workspace title="Manuscript" action={<button className="primary" onClick={()=>beginAdd('book')}><Plus size={16}/> Add to manuscript</button>}><Empty title="Start a manuscript"><button onClick={()=>setImporting(true)}><FileUp size={16}/> Import Markdown or InkSpine</button></Empty></Workspace>;break;
    case 'Encyclopedia':case 'Characters':case 'Workbench':content=<Collection key={page+project.id} project={project} section={page} go={go} add={beginAdd} refresh={refresh}/>;break;
    case 'Maps':content=<Maps project={project} go={go} refresh={refresh}/>;break;
    case 'Timeline':content=<Timeline project={project} go={go} add={()=>beginAdd('event')}/>;break;
    case 'Plot':content=<Plot project={project} go={go} add={beginAdd} move={move}/>;break;
    case 'Relationships':content=<Relationships project={project} go={go} refresh={refresh}/>;break;
    case 'Revision':content=<RevisionWorkspace key={project.id+':'+selected+':'+revision} project={project} active={item||manuscript} initial={revision} go={go}/>;break;
    case 'Export':content=<ExportWorkspace project={project} active={item||manuscript}/>;break;
    case 'Settings':content=<Settings key={project.id} openDrive={()=>setDrive(true)} driveOpen={drive} project={project} theme={theme} onTheme={setTheme} openImport={()=>setImporting(true)} rename={async title=>{await api(endpoint(project),'PATCH',{title});await refresh();await list();}}/>;break;
  }
  return <div className={'app '+(focus?'is-focus ':'')+(!outlineVisible?'hide-outline ':'')+(sidebar?'nav-open ':'')+(mobileOutline?'mobile-outline ':'')+(mobileContext?'context-open ':'')+(inWriter&&(context||mobileContext)?'has-context':'')}>
    <aside className="primary-nav">
      <Logo/>
      {nav}
      <div className="nav-footer"><span className="local-dot"/> Local workspace</div>
    </aside>
    <div className="shell">
      <header className="topbar">
        <div className="top-left">
          <button className="plain mobile-toggle icon-button" aria-label="Toggle navigation" onClick={()=>setSidebar(!sidebar)}><Menu size={21}/></button>
          {!focus&&<IconButton label="Toggle manuscript outline" onClick={()=>matchMedia('(max-width: 640px)').matches?setMobileOutline(x=>!x):setOutlineVisible(x=>!x)}><PanelLeft size={18}/></IconButton>}
          <details className="universe-menu"><summary><Globe2 size={16}/><span>{project?.title||'Your universes'}</span><ChevronDown size={13}/></summary>
            <div className="popover universe-pop">{universes.map(u=><button className="plain result" key={u.id} onClick={async e=>{
              e.currentTarget.closest('details')?.removeAttribute('open');
              try{activate(await api<Project>('/api/universes/'+u.id));}catch(e){report(e);}
            }}>{u.title}{u.id===project?.id&&<CircleCheck size={15}/>}</button>)}
              <button className="plain result" onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setNewUniverse(true);}}><Plus size={16}/>New universe</button>
              <button className="plain result" onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');setImporting(true);}}><FileUp size={16}/>Import project</button>
            </div>
          </details>
        </div>
        <div className="top-actions">
          {project&&<button className="drive-trigger" title="Sync with Google Drive" aria-label="Sync with Google Drive" onClick={()=>setDrive(true)}><CloudUpload size={16}/><span>Drive</span></button>}
          <IconButton label="Night mode" active={theme==='dark'} pressed={theme==='dark'} onClick={toggleNightMode}>
            {theme==='dark'?<Sun/>:<Moon/>}
          </IconButton>
          <button className="search-trigger" aria-label="Search" onClick={()=>setSearch(true)} disabled={!project}><Search size={16}/><span>Search</span><kbd>Ctrl K</kbd></button>
          <button className="import-trigger" aria-label="Import" onClick={()=>setImporting(true)}><FileUp size={16}/><span>Import</span></button>
        </div>
      </header>
      {(error||notice)&&<div className={'notice app-notice '+(error?'error':'')} role={error?'alert':'status'}><span>{error||notice}</span><IconButton label="Dismiss notice" onClick={()=>{setError('');setNotice('');}}><X size={15}/></IconButton></div>}
      <div className={'main-grid '+(!inWriter?'wide-workspace':'')}>
        {project&&<Outline project={project} item={item} go={go} add={()=>beginAdd()} move={async(...args)=>{try{await move(...args);}catch(e){report(e);}}}/>}
        <main className="center" id="workspace">
          {inWriter&&item&&<div className="breadcrumbs">
            <button className="plain" onClick={()=>navigate(page)}>{page}</button>
            {chain.slice(-2).map(parent=><span key={parent.id}><ChevronRight size={13}/><button className="plain" onClick={()=>go(parent.id)}>{parent.title}</button></span>)}
            <span><ChevronRight size={13}/><strong>{item.title}</strong></span>
          </div>}
          {content}
        </main>
        {project&&item&&inWriter&&(context||mobileContext)&&<Inspector key={item.id} item={item} project={project} patch={fields=>patch(item.id,fields)} go={go} onClose={()=>{setContext(false);setMobileContext(false);}}/>}
      </div>
    </div>
    {sidebar&&<button className="mobile-backdrop" aria-label="Close navigation" onClick={()=>setSidebar(false)}/>}
    {search&&project&&<SearchDialog project={project} onClose={()=>setSearch(false)} go={go}/>}
    {drive&&project&&<DriveDialog project={project} close={()=>setDrive(false)} openImport={()=>setImporting(true)}/>}
    {importing&&<ImportDialog onClose={()=>setImporting(false)} onImport={openProject}/>}
    {newUniverse&&<Dialog title="New universe" onClose={()=>setNewUniverse(false)}><form className="form" onSubmit={async e=>{
      e.preventDefault();const title=new FormData(e.currentTarget).get('title');
      try{openProject(await api<Project>('/api/universes','POST',{title}));}catch(error){report(error);}
    }}><label className="field">Universe name<input name="title" autoFocus required maxLength={200}/></label><div className="form-actions"><button className="primary">Create universe</button></div></form></Dialog>}
    {newItem&&project&&<NewItem project={project} kind={newItem.kind} parent={newItem.parent} initialCategory={newItem.category} onClose={()=>setNewItem(null)} onCreate={create}/>}
    {moveItem&&item&&project&&<MoveItem project={project} item={item} onClose={()=>setMoveItem(false)} onMove={(parent,before)=>move(item.id,parent,before)}/>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
