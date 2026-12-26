import {useEffect,useRef,useState} from 'react';
import {Archive, ArrowDownToLine, Clock, CloudUpload, DatabaseBackup, Download, FileUp, Printer, RotateCcw, ShieldCheck} from 'lucide-react';
import {Empty} from './components';
import {android} from './mobile';
import {DriveReceipt,saveArchive,type BackupInfo} from './drive';
import {Readable} from './editor';
import {Workspace} from './workspaces';
import {api,count,docPath,download,endpoint,manuscriptKinds,ordered,saveBlob,type Doc,type Item,type Project,type Revision} from './model';

function diff(before:string,after:string) {
  const x=before.split('\n'),y=after.split('\n');
  if(x.length*y.length>800_000)return [{old:before,next:after,changed:before!==after}];
  const stride=y.length+1;
  const lengths=new Uint32Array((x.length+1)*stride);
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)
    lengths[i*stride+j]=x[i]===y[j]?1+lengths[(i+1)*stride+j+1]:Math.max(lengths[(i+1)*stride+j],lengths[i*stride+j+1]);
  const rows:{old:string;next:string;changed:boolean}[]=[];
  let i=0,j=0;
  while(i<x.length||j<y.length){
    if(i<x.length&&j<y.length&&x[i]===y[j]){rows.push({old:x[i++],next:y[j++],changed:false});}
    else if(i<x.length&&(j===y.length||lengths[(i+1)*stride+j]>=lengths[i*stride+j+1]))rows.push({old:x[i++],next:'',changed:true});
    else rows.push({old:'',next:y[j++],changed:true});
  }
  return rows;
}

export function RevisionWorkspace({project,active,initial,go}:{project:Project;active?:Item;initial?:string;go:(id:string)=>void}) {
  const [id,setId]=useState(active?.id||'');
  const [revision,setRevision]=useState(initial||'');
  const [history,setHistory]=useState<Revision[]>([]);
  const [current,setCurrent]=useState<Doc|null>(null);
  const [old,setOld]=useState<Doc|null>(null);
  const [label,setLabel]=useState('');
  const [tab,setTab]=useState('Versions');
  const [error,setError]=useState('');
  const [issues,setIssues]=useState<{id:string;related?:string;text:string}[]>([]);
  const item=project.nodes[id];
  const path=endpoint(project,'/nodes/'+id+'/history');
  async function load() {
    if(!id)return;
    const [doc,versions]=await Promise.all([api<Doc>(docPath(project,id)),api<Revision[]>(path)]);
    setCurrent(doc);setHistory(versions);
  }
  useEffect(()=>{
    let isCurrent=true;
    setOld(null);setCurrent(null);setHistory([]);
    if(!id)return;
    void Promise.all([api<Doc>(docPath(project,id)),api<Revision[]>(path)]).then(([doc,history])=>{
      if(isCurrent){setCurrent(doc);setHistory(history);}
    }).catch(error=>{if(isCurrent)setError(error.message);});
    return()=>{isCurrent=false;};
  },[id,project.id]);
  useEffect(()=>{
    let isCurrent=true;
    if(revision&&id)void api<Doc>(path+'/'+revision).then(doc=>{if(isCurrent)setOld(doc);}).catch(error=>{if(isCurrent)setError(error.message);});
    else setOld(null);
    return()=>{isCurrent=false;};
  },[id,project.id,revision]);
  useEffect(()=>{
    if(tab==='Continuity')void api<typeof issues>(endpoint(project,'/continuity')).then(setIssues).catch(e=>setError(e.message));
  },[tab,project.id]);
  const words=count(current?.text||'');
  const sentences=(current?.text||'').match(/[^.!?]+[.!?]+|[^.!?]+$/g)||[];
  const paragraphs=(current?.text||'').split(/\n\s*\n/).filter(s=>s.trim());
  const repeated:Record<string,number>={};
  for(const word of (current?.text||'').toLowerCase().match(/[\p{L}]{4,}/gu)||[])repeated[word]=(repeated[word]||0)+1;
  const most=Object.entries(repeated).filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,12);
  return <Workspace title="Revision" action={<div className="segmented">{['Versions','Analysis','Continuity'].map(name=><button key={name} className={tab===name?'selected':''} onClick={()=>setTab(name)}>{name}</button>)}</div>}>
    {tab!=='Continuity'&&<div className="filters"><select aria-label="Document to review" value={id} onChange={e=>{setId(e.target.value);setRevision('');}}><option value="">Choose a document</option>
      {ordered(project).map(n=><option key={n.id} value={n.id}>{n.title}{n.archived?' (archived)':''}</option>)}</select>{item&&<button onClick={()=>go(id)}>Open document</button>}</div>}
    {error&&<p role="alert" className="form-error">{error}</p>}
    {tab==='Versions'&&(item?<><div className="line"><input placeholder="Snapshot name" aria-label="Snapshot name" value={label} onChange={e=>setLabel(e.target.value)}/>
      <button className="primary" onClick={async()=>{try{const saved=await api<Revision>(path,'POST',{title:label.trim()||'Manual snapshot'});await load();setRevision(saved.id);setLabel('');}catch(e){setError((e as Error).message);}}}><Archive size={16}/> Save snapshot</button></div>
      {!!history.length&&<div className="filters"><select aria-label="Saved version" value={revision} onChange={e=>setRevision(e.target.value)}><option value="">Choose a version to compare</option>
        {history.map(v=><option key={v.id} value={v.id}>{v.label} · {new Date(v.date).toLocaleString()}</option>)}</select>
        {old&&current&&<button onClick={async()=>{if(confirm('Restore this version? The current text will be saved as a snapshot first.')){
          try{await api(path+'/'+revision+'/restore','POST',current);await load();}catch(e){setError((e as Error).message);}
        }}}><RotateCcw size={16}/> Restore text</button>}</div>}
      {old&&current?<div className="diff"><div className="diff-row"><strong>Saved version</strong><strong>Current text</strong></div>{diff(old.text,current.text).map((row,i)=><div className="diff-row" key={i}><pre className={row.changed&&row.old?'removed':''}>{row.old}</pre><pre className={row.changed&&row.next?'added':''}>{row.next}</pre></div>)}</div>:
        <Empty title={history.length?'Choose a version to compare':'No saved versions yet'}><p>Save a named milestone before making substantial edits.</p></Empty>}
    </>:<Empty title="Choose a document to review"/>)}
    {tab==='Analysis'&&current&&<div className="dash-grid">
      <section className="surface"><h2>Manuscript statistics</h2><dl className="stats"><dt>Words</dt><dd>{words}</dd><dt>Paragraphs</dt><dd>{paragraphs.length}</dd><dt>Sentences</dt><dd>{sentences.length}</dd><dt>Words per sentence</dt><dd>{(words/Math.max(1,sentences.length)).toFixed(1)}</dd><dt>Words per paragraph</dt><dd>{(words/Math.max(1,paragraphs.length)).toFixed(1)}</dd><dt>Words inside quotes</dt><dd>{count((current.text.match(/“[^”]*”|"[^"]*"/g)||[]).join(' '))}</dd></dl></section>
      <section className="surface"><h2>Repeated words</h2><dl className="stats">{most.map(([word,n])=><div key={word} className="context-pair"><dt>{word}</dt><dd>{n}</dd></div>)}</dl></section>
    </div>}
    {tab==='Continuity'&&(issues.length?<div className="surface">{issues.map((issue,i)=><div key={i} className="between connection"><span>{issue.text}</span><div className="line"><button onClick={()=>go(issue.id)}>View source</button>{issue.related&&<button onClick={()=>go(issue.related!)}>Related item</button>}</div></div>)}</div>:<Empty title="No issues found in recorded dates and locations"/>)}
  </Workspace>;
}

export function ExportWorkspace({project,active}:{project:Project;active?:Item}) {
  const [selection,setSelection]=useState('');
  const [title,setTitle]=useState('');
  const [author,setAuthor]=useState('');
  const [format,setFormat]=useState('md');
  const [toc,setToc]=useState(true);
  const [paper,setPaper]=useState('a4');
  const [preview,setPreview]=useState<{title:string;text:string}|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let isCurrent=true;
    if(selection==='encyclopedia'){
      const entries=ordered(project).filter(n=>n.kind==='entry'&&!n.archived);
      void Promise.all(entries.map(n=>api<Doc>(docPath(project,n.id)).then(d=>'# '+n.title+'\n\n'+d.text))).then(pages=>{
        if(isCurrent)setPreview({title:project.title+' encyclopedia',text:pages.join('\n\n')});
      }).catch(e=>{if(isCurrent)setError(e.message);});
    }else{
      void api<{title:string;text:string}>(endpoint(project,'/preview'+(selection?'?selection='+selection:''))).then(data=>{if(isCurrent)setPreview(data);}).catch(e=>{if(isCurrent)setError(e.message);});
    }
    return()=>{isCurrent=false;};
  },[project.id,selection]);
  return <Workspace title="Export" action={<button onClick={()=>android?android.print():window.print()}><Printer size={16}/> Print preview</button>}>
    <div className="export-layout">
      <form className="surface form export-panel" onSubmit={async e=>{
        e.preventDefault();setError('');setBusy(true);
        try{
          if(selection==='encyclopedia'&&preview)saveBlob(new Blob([preview.text],{type:'text/markdown'}),(title||preview.title)+'.md');
          else await download(endpoint(project,'/export'),{selection:selection||null,title,author,format,toc,paper},(title||preview?.title||'manuscript')+'.'+format);
        }catch(error){setError((error as Error).message);}finally{setBusy(false);}
      }}>
        <label className="field">Content<select value={selection} onChange={e=>{setSelection(e.target.value);setPreview(null);setError('');}}>
          <option value="">Complete manuscript</option><option value="encyclopedia">Entire encyclopedia as Markdown</option>
          {active&&!active.archived&&<optgroup label="Current document"><option value={active.id}>{active.title}</option></optgroup>}
          <optgroup label="Select a document">{ordered(project).filter(n=>!n.archived&&n.id!==active?.id&&(manuscriptKinds.includes(n.kind)||n.kind==='entry')).map(n=><option value={n.id} key={n.id}>{n.title} · {n.kind}</option>)}</optgroup>
        </select></label>
        <label className="field">Title<input value={title} placeholder={preview?.title} onChange={e=>setTitle(e.target.value)}/></label>
        <label className="field">Author<input value={author} onChange={e=>setAuthor(e.target.value)}/></label>
        {selection!=='encyclopedia'&&<><label className="field">Format<select value={format} onChange={e=>setFormat(e.target.value)}>
          <option value="md">Markdown</option>{!android&&<><option value="html">HTML</option><option value="docx">Word (.docx)</option><option value="epub">EPUB</option><option value="pdf">PDF</option></>}
        </select></label>
        <label className="field">Page size<select value={paper} onChange={e=>setPaper(e.target.value)}><option value="a4">A4</option><option value="letter">US Letter</option></select></label>
        <label className="line"><input type="checkbox" checked={toc} onChange={e=>setToc(e.target.checked)}/>Include table of contents</label></>}
        {error&&<p role="alert" className="form-error">{error}</p>}
        <button className="primary" disabled={busy||!preview?.text}><Download size={15}/>{busy?'Exporting…':'Download export'}</button>
      </form>
      <article className="export-preview"><h2>{title||preview?.title||'Preview'}</h2>{author&&<p className="eyebrow">{author}</p>}{preview?.text?<Readable project={project} text={preview.text}/>:<p className="muted">There is no prose in this selection.</p>}</article>
    </div>
  </Workspace>;
}

export function Settings({project,theme,onTheme,openImport,rename,openDrive,driveOpen}:{openDrive:()=>void;driveOpen:boolean;project:Project;theme:string;onTheme:(value:string)=>void;openImport:()=>void;rename:(title:string)=>Promise<void>}) {
  const [backup,setBackup]=useState<BackupInfo|null>(null);
  const [title,setTitle]=useState(project.title);
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const path=endpoint(project,'/backup');
  useEffect(()=>{if(!driveOpen)void api<BackupInfo>(path).then(setBackup).catch(e=>setStatus(e.message));},[path,driveOpen]);
  return <Workspace title="Settings"><div className="settings-grid">
    <article className="surface form"><h2>Appearance</h2><div className="theme-picker">{['parchment','light','dark'].map(x=><button className={'theme-option '+x+(theme===x?' selected':'')} onClick={()=>onTheme(x)} aria-pressed={theme===x} key={x}><span aria-hidden="true">Aa</span>{x==='dark'?'Night':x}</button>)}</div></article>
    <article className="surface form"><h2>Universe</h2><form className="line" onSubmit={async e=>{e.preventDefault();try{await rename(title);setStatus('Universe name saved.');}catch(e){setStatus((e as Error).message);}}}>
      <input value={title} onChange={e=>setTitle(e.target.value)} aria-label="Universe name" required maxLength={200}/><button>Save name</button></form>
      <button onClick={openImport}><FileUp size={16}/> Import or restore a universe</button></article>
    <article className="surface form"><h2><ShieldCheck size={19}/> Local storage and backups</h2>{backup&&<>{android?<p>Projects and local backups are stored inside Studio. Save a copy to Drive or Downloads before uninstalling.</p>:<>
      <p>Library folder<br/><code>{backup.root}</code></p>
      <p>Local backups for this universe<br/><code>{backup.backup_folder}</code></p>
      {backup.mirror&&<p>Backup mirror · <code>{backup.mirror}</code></p>}
      {backup.drive.target&&<p>Google Drive · {backup.drive.automatic?backup.drive.target:'My Drive → '+backup.drive.target}</p>}
      <DriveReceipt drive={backup.drive}/>
      {backup.drive.last_error&&<p className="form-error">{backup.drive.last_error}</p>}</>}
      <div className="line"><button onClick={openDrive}><CloudUpload size={17}/>Sync with Google Drive</button>
      <button className="primary" disabled={busy} onClick={async()=>{setBusy(true);try{
        const result=await api<{mirror_error?:boolean}>(path,'POST');setBackup(await api(path));setStatus(result.mirror_error?'Backup created locally. The mirror could not be reached.':'Backup created.');
      }catch(error){setStatus((error as Error).message);}finally{setBusy(false);}}}><DatabaseBackup size={17}/> {busy?'Backing up…':'Back up now'}</button>
      </div>
      {backup.archives.map(file=><a className="backup-row" key={file.name} href={path+'/'+file.name} download onClick={e=>{if(android){e.preventDefault();void saveArchive(project,file.name).catch(error=>setStatus(error.message));}}}><Clock size={15}/>{new Date(file.modified*1000).toLocaleString()}<span>{Math.max(1,Math.round(file.size/1024))} KB</span><ArrowDownToLine size={15}/></a>)}</>}
      {status&&<p role="status">{status}</p>}</article>
  </div></Workspace>;
}
