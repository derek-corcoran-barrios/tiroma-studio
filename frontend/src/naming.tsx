import {useEffect,useRef,useState} from 'react';
import {Copy,Plus,Shuffle,Upload} from 'lucide-react';
import {Dialog} from './components';
import {api,endpoint,type Item,type Project} from './model';

type Kind = 'person'|'place';
type Traditions = Record<string,Partial<Record<Kind,string[]>>>;

function displayPattern(pattern:string) {
  return pattern==='default'?'Any':pattern.charAt(0).toUpperCase()+pattern.slice(1);
}

export function NameGenerator({project,go,refresh,onClose}:{
  project:Project; go:(id:string)=>void; refresh:()=>Promise<void>; onClose:()=>void;
}) {
  const [traditions,setTraditions]=useState<Traditions|null>(null);
  const [chosenCulture,setCulture]=useState('');
  const [chosenKind,setKind]=useState<Kind>('person');
  const [chosenPattern,setPattern]=useState('');
  const [count,setCount]=useState('10');
  const [avoidExisting,setAvoidExisting]=useState(true);
  const [replace,setReplace]=useState(false);
  const [busy,setBusy]=useState(false);
  const [names,setNames]=useState<string[]>([]);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const upload=useRef<HTMLInputElement>(null);
  const base=endpoint(project,'/naming');

  useEffect(()=>{
    let active=true;
    void api<Traditions>(base).then(value=>{if(active)setTraditions(value);}).catch(e=>{
      if(active){setTraditions({});setError(e.message);}
    });
    return()=>{active=false;};
  },[base]);

  const cultures=Object.keys(traditions||{});
  const culture=cultures.includes(chosenCulture)?chosenCulture:cultures[0]||'';
  const available=traditions?.[culture]||{};
  const kind=available[chosenKind]?chosenKind:available.person?'person':'place';
  const patterns=available[kind]||[];
  const variant=patterns.includes(chosenPattern)?chosenPattern:patterns[0]||'';

  function clearResults() {
    setNames([]);
    setError('');
    setMessage('');
  }

  async function importFiles(files:FileList|null) {
    if(!files?.length) return;
    clearResults();
    setBusy(true);
    const form=new FormData();
    for(const file of files) form.append('files',file);
    if(replace) form.append('replace','true');
    try {
      await api(base+'/import','POST',form);
      const updated=await api<Traditions>(base);
      setTraditions(updated);
      setMessage(Object.keys(updated).length+' naming traditions in this universe.');
    } catch(e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(value:string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copied to clipboard.');
    } catch {
      setError('Select the names below to copy them.');
    }
  }

  async function saveName(name:string) {
    setBusy(true);
    setError('');
    try {
      const entry=await api<Item>(endpoint(project,'/nodes'),'POST',{
        title:name,
        kind:'entry',
        meta:{
          category:kind==='person'?'Characters':'Places',
          canon:'Proposed idea',
          naming_tradition:culture,
          naming_pattern:variant,
        },
      });
      await refresh();
      go(entry.id);
      onClose();
    } catch(e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="Name generator" onClose={onClose} wide>
    <div className="naming-import line">
      <input type="file" accept=".r,.R,.json" hidden multiple ref={upload} onChange={event=>{
        void importFiles(event.target.files);
        event.target.value='';
      }}/>
      <button type="button" disabled={busy} onClick={()=>upload.current?.click()}><Upload size={16}/> Import naming rules</button>
      {cultures.length>0&&<label className="line"><input type="checkbox" checked={replace} disabled={busy} onChange={event=>setReplace(event.target.checked)}/>Replace matching traditions</label>}
    </div>
    {traditions===null?<p className="muted">Opening naming traditions…</p>:
    cultures.length===0?<p className="muted">Import an R naming bank or a JSON rules file to generate names for this universe.</p>:
    <form className="form" onSubmit={async event=>{
      event.preventDefault();
      clearResults();
      setBusy(true);
      try {
        const batch=await api<{names:string[]}>(base+'/generate','POST',{
          culture,kind,variant,count:Number(count),avoid_existing:avoidExisting,
        });
        setNames(batch.names);
      } catch(e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    }}>
      <fieldset className="naming-fields" disabled={busy}>
        <label className="field">Tradition<select value={culture} onChange={event=>{setCulture(event.target.value);setPattern('');clearResults();}}>
          {cultures.map(label=><option key={label}>{label}</option>)}
        </select></label>
        <label className="field">Name for<select value={kind} onChange={event=>{setKind(event.target.value as Kind);setPattern('');clearResults();}}>
          {available.person&&<option value="person">Character</option>}
          {available.place&&<option value="place">Place</option>}
        </select></label>
        <label className="field">{kind==='person'?'Naming pattern':'Place type'}<select value={variant} onChange={event=>{setPattern(event.target.value);clearResults();}}>
          {patterns.map(pattern=><option key={pattern} value={pattern}>{displayPattern(pattern)}</option>)}
        </select></label>
        <label className="field">Count<input value={count} type="number" min="1" max="100" required onChange={event=>{setCount(event.target.value);clearResults();}}/></label>
      </fieldset>
      <div className="between naming-options">
        <label className="line"><input type="checkbox" checked={avoidExisting} onChange={event=>{setAvoidExisting(event.target.checked);clearResults();}} disabled={busy}/>Skip names already in the encyclopedia</label>
        <button className="primary" disabled={busy||!variant}><Shuffle size={16}/>Generate names</button>
      </div>
    </form>}
    {error&&<p role="alert" className="form-error naming-feedback">{error}</p>}
    {message&&<p role="status" className="naming-feedback muted">{message}</p>}
    {names.length>0&&<section className="naming-results">
      <div className="between"><h3>{names.length} suggestions</h3><button type="button" onClick={()=>void copy(names.join('\n'))}><Copy size={15}/>Copy all</button></div>
      <ul className="naming-list">{names.map(name=><li key={name} className="between">
        <span className="suggested-name">{name}</span>
        <button type="button" disabled={busy} onClick={()=>void saveName(name)}><Plus size={15}/>Create proposed entry</button>
      </li>)}</ul>
    </section>}
  </Dialog>;
}
