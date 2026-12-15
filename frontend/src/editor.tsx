import {useEffect, useRef, useState, type ReactNode} from 'react';
import {EditorContent, useEditor} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {Markdown} from '@tiptap/markdown';
import Image from '@tiptap/extension-image';
import {
  Bold, Italic, Heading2, Quote, List, ListOrdered, Minus, ImagePlus, Link2, Undo2, Redo2,
  Maximize, Minimize, Eye, Code2, PanelRight, Check, CircleAlert, X, MessageSquarePlus,
} from 'lucide-react';
import DOMPurify from 'dompurify';
import {marked} from 'marked';
import {entryReference, renderReferenceMarkdown} from './entry-reference';
import {api, ApiError, count, docPath, endpoint, remember, store, type Doc, type Item, type Project} from './model';

export function IconButton({label, children, onClick, active=false, disabled=false, pressed}:{label:string; children:ReactNode; onClick:()=>void; active?:boolean; disabled?:boolean; pressed?:boolean}) {
  return <button type="button" className={'icon-button'+(active?' active':'')} title={label} aria-label={label} aria-pressed={pressed} onClick={onClick} disabled={disabled}>{children}</button>;
}

const advanced = /\[\[|\[\^|^---\s*$|^\|.*\|\s*$|^\s*<\/?[a-z!]|^\s*\[.*\]:\s+/im;
type Draft = Doc & {pending:boolean};
function useDraft(p:Project, item:Item, onSaved:()=>void) {
  const key = 'draft:'+p.id+':'+item.id;
  const path = docPath(p,item.id);
  const [doc, setDoc] = useState<Draft|null>(null);
  const [message,setMessage] = useState('');
  const [conflict,setConflict] = useState<Doc|null>(null);
  const current = useRef<Draft|null>(null);
  const running = useRef(false);
  const saving = useRef<number|undefined>(undefined);
  const alive = useRef(true);
  const callback = useRef(onSaved);
  callback.current = onSaved;

  function update(value:Draft) {
    current.current = value;
    if (alive.current) setDoc(value);
    const stored = remember(key, value.pending?value:undefined);
    if (!stored && value.pending && alive.current) setMessage('Browser recovery storage is full. Keep this tab open until the save finishes.');
  }
  async function save(preserve=false) {
    const before = current.current;
    if (running.current || !before?.pending) return;
    running.current = true;
    if (alive.current) setMessage('Saving…');
    try {
      const result = await api<Doc>(path,'PUT',{text:before.text,version:before.version,preserve});
      const latest = current.current!;
      const pending = latest.text !== before.text;
      update({text:latest.text,version:result.version,pending});
      if (alive.current) { setMessage(''); setConflict(null); callback.current(); }
      if (pending) saving.current = window.setTimeout(() => void save(), 100);
    } catch (error) {
      if (alive.current) {
        if (error instanceof ApiError && error.status === 409) {
          setConflict(error.data as Doc);
          setMessage('Changed on disk');
        } else setMessage(error instanceof Error ? error.message : 'Save failed');
      }
    } finally { running.current = false; }
  }

  useEffect(() => {
    alive.current = true;
    async function check() {
      try {
        const disk = await api<Doc>(path);
        if (!alive.current || running.current) return;
        const local = current.current || store<Draft|null>(key,null);
        if (!local?.pending || local.text === disk.text) {
          if (!local || local.version !== disk.version || local.pending) update({...disk,pending:false});
        } else {
          update(local);
          if (local.version !== disk.version) { setConflict(disk); setMessage('Changed on disk'); }
          else saving.current = window.setTimeout(() => void save(), 300);
        }
      } catch (error) {
        if (alive.current) {
          const recovery = store<Draft|null>(key,null);
          if (!current.current && recovery) update(recovery);
          setMessage(error instanceof Error ? error.message : 'Could not open this document.');
        }
      }
    }
    void check();
    const onVisibility = () => { if (!document.hidden) void check(); };
    const sync = window.setInterval(() => { if (!document.hidden && !current.current?.pending) void check(); }, 12000);
    window.addEventListener('focus', onVisibility);
    document.addEventListener('visibilitychange',onVisibility);
    return () => {
      alive.current = false;
      window.clearTimeout(saving.current);
      window.clearInterval(sync);
      window.removeEventListener('focus',onVisibility);
      document.removeEventListener('visibilitychange',onVisibility);
      void save();
    };
  },[key]);

  return {doc, message, conflict, save, change(text:string) {
    const before = current.current;
    if (!before || text === before.text) return;
    update({...before,text,pending:true});
    window.clearTimeout(saving.current);
    if (!conflict) saving.current = window.setTimeout(() => void save(), 675);
  }, resolve(keep:boolean) {
    if (!conflict || !current.current) return;
    if (keep) {
      update({...current.current,version:conflict.version,pending:true});
      void save(true);
    } else {
      const local = current.current;
      void api(path.replace(/\/text$/, '/recovery'),'POST',{text:local.text,version:local.version})
        .then(()=>{update({...conflict,pending:false});setMessage('');setConflict(null);})
        .catch(error=>setMessage(error.message));
      return;
    }
    setConflict(null);
  }};
}

function mediaPath(p:Project,item:Item|undefined, url:string) {
  if (url.startsWith('assets/')) return endpoint(p,'/'+url);
  if (url.startsWith('/api/universes/')) {
    const match = url.match(/^\/api\/universes\/[a-f0-9-]+\/(assets|original)\/(.*)$/);
    if (match) return endpoint(p,'/'+match[1]+'/'+match[2]);
  }
  if (/^(https?:|data:|\/|#|[a-z]+:)/i.test(url)) return url;
  const source = item?.meta.import_path;
  if (!source) return url;
  const base = new URL(source,'https://tiroma.invalid/');
  const next = new URL(url,base);
  return endpoint(p,'/original'+next.pathname);
}

export function previewHtml(p:Project, text:string, item?:Item) {
  const linked = text.replace(/\[\[([a-f0-9-]{36})(?:\|([^\]\n]+))?\]\]/g,(_a,id,label) => label || p.nodes[id]?.title || id);
  const parsed = p.reference_names && linked.includes('@')
    ? renderReferenceMarkdown(linked,p.reference_names)
    : marked.parse(linked,{async:false});
  const container = document.createElement('template');
  container.innerHTML = DOMPurify.sanitize(parsed,{FORBID_TAGS:['style','iframe','video','audio','svg','form']});
  container.content.querySelectorAll('img').forEach(image => {
    const url = mediaPath(p,item,image.getAttribute('src') || '');
    image.removeAttribute('srcset');
    if (url.startsWith('/api/universes/')) image.src = url;
    else image.removeAttribute('src');
  });
  container.content.querySelectorAll('a').forEach(a => {
    const href = a.getAttribute('href') || '';
    if (!href.startsWith('#')) { a.target='_blank'; a.rel='noopener noreferrer'; }
  });
  return container.innerHTML;
}
export function Readable({project,text,item}:{project:Project;text:string;item?:Item}) {
  return <div className="readable" dangerouslySetInnerHTML={{__html:previewHtml(project,text,item)}}/>;
}

type Mention = {term:string; start:number; end:number; ids:string[]};
export function Writer({project,item,go,actions,focus,setFocus,context,toggleContext,onSaved,onRename,onDescribe}:{
  project:Project; item:Item; go:(id:string)=>void; actions:ReactNode; focus:boolean; setFocus:(value:boolean)=>void;
  context:boolean; toggleContext:()=>void; onSaved:()=>void; onRename:(title:string)=>void;
  onDescribe:(summary:string)=>Promise<void>;
}) {
  const namesRef = useRef(project.reference_names ?? {});
  namesRef.current = project.reference_names ?? {};
  const draft = useDraft(project,item,onSaved);
  const {doc} = draft;
  const [mode,setMode] = useState<'write'|'source'|'read'>(store('mode','write'));
  const [query,setQuery] = useState<string|null>(null);
  const [matches,setMatches] = useState<Mention[]>([]);
  const [showMentions,setShowMentions] = useState(false);
  const [snippet,setSnippet] = useState<{item:Item;text:string}|null>(null);
  const [typewriter,setTypewriter] = useState(store('typewriter',false));
  const [font,setFont] = useState(store('font',19));
  const [width,setWidth] = useState(store('width',670));
  const [spacing,setSpacing] = useState(store('spacing',1.8));
  const [fileError,setFileError] = useState('');
  const [title,setTitle] = useState(item.title);
  const [descriptionEdit,setDescriptionEdit] = useState<string|null>(null);
  const [descriptionError,setDescriptionError] = useState('');
  const [savingDescription,setSavingDescription] = useState(false);
  const descriptionSaving = useRef(false);
  const savedDescription = typeof item.meta.summary === 'string' ? item.meta.summary : '';
  const description = descriptionEdit ?? savedDescription;
  const descriptionDirty = description !== savedDescription;
  const ready = useRef(false);
  const editable = useRef<HTMLTextAreaElement>(null);
  const cursorRestored = useRef<string|null>(null);
  const typewriterRef = useRef(typewriter);
  typewriterRef.current = typewriter;
  const upload = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const source = mode === 'source' || (mode === 'write' && !!doc && advanced.test(doc.text));
  const rich = mode === 'write' && !source;
  const cursorKey = 'cursor:'+project.id+':'+item.id;
  const editor = useEditor({
    extensions:[StarterKit,Image.extend({
      renderHTML({HTMLAttributes}) {
        const src = mediaPath(project,item,String(HTMLAttributes.src||''));
        return ['img',{...HTMLAttributes,src:src.startsWith('/api/universes/')?src:undefined}];
      },
    }),entryReference(()=>namesRef.current),Markdown],
    content:'',
    editorProps:{attributes:{class:'prose-editor','aria-label':'Rich text manuscript'}},
    onUpdate:({editor}) => {
      if (ready.current) draftRef.current.change(editor.getMarkdown());
    },
    onSelectionUpdate:({editor}) => {
      remember(cursorKey,{rich:editor.state.selection.from});
      if (typewriterRef.current) editor.view.domAtPos(editor.state.selection.from).node.parentElement?.scrollIntoView({block:'center'});
    },
  });
  useEffect(() => {
    if (!editor || !doc || !rich) { ready.current=false; return; }
    if (!ready.current || (!doc.pending && editor.getMarkdown() !== doc.text && doc.version !== cursorRestored.current)) {
      editor.commands.setContent(doc.text,{contentType:'markdown',emitUpdate:false});
      if (!ready.current) {
        const position = store<{rich?:number}>(cursorKey,{}).rich || 1;
        editor.commands.setTextSelection(Math.min(position,editor.state.doc.content.size));
      }
      ready.current = true;
      cursorRestored.current = doc.version;
    }
  },[editor,doc,rich,cursorKey]);
  useEffect(() => {
    if (source && editable.current) {
      const start = store<{source?:number}>(cursorKey,{}).source || 0;
      editable.current.setSelectionRange(start,start);
    }
  },[source,Boolean(doc)]);
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    const timeout = setTimeout(() => {
      void api<Mention[]>(endpoint(project,'/mentions'),'POST',{text:doc.text,version:doc.version})
        .then(value => {if (!cancelled) setMatches(value);}).catch(() => {});
    },500);
    return () => {cancelled=true; clearTimeout(timeout);};
  },[doc?.text, project]);
  useEffect(() => {
    function keyboard(event:KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); void draftRef.current.save();
      }
    }
    document.addEventListener('keydown',keyboard);
    return () => document.removeEventListener('keydown',keyboard);
  },[]);

  function switchMode(value:typeof mode) { setMode(value); remember('mode',value); }
  function insert(value:string, after='') {
    const field = editable.current;
    if (field && doc) {
      const start = field.selectionStart, end = field.selectionEnd;
      const selection = doc.text.slice(start,end);
      draft.change(doc.text.slice(0,start)+value+selection+after+doc.text.slice(end));
      requestAnimationFrame(() => {field.focus(); field.setSelectionRange(start+value.length,start+value.length+selection.length);});
    } else if (editor && doc) {
      editor.chain().focus().insertContent(value + after).run();
    }
  }
  function link(entry:Item, span?:Mention) {
    if (!doc) return;
    const raw = '[['+entry.id+']]';
    const field = editable.current;
    const cursor = field?.selectionStart ?? doc.text.length;
    const opening = doc.text.slice(0,cursor).match(/\[\[$/);
    const start = span?.start ?? (opening ? cursor-2 : cursor);
    const end = span?.end ?? field?.selectionEnd ?? cursor;
    const label = span && !span.term.startsWith('[[') ? '|'+span.term : '';
    draft.change(doc.text.slice(0,start)+(label ? '[['+entry.id+label+']]' : raw)+doc.text.slice(end));
    switchMode('source');
    setQuery(null);
  }
  const linkable = Object.values(project.nodes).filter(n => n.kind === 'entry' && !n.archived);
  const suggestions = linkable.filter(n => n.title.toLowerCase().includes((query || '').toLowerCase())).slice(0,12);
  async function asset(file?:File) {
    if (!file) return;
    const data = new FormData(); data.append('file',file);
    try {
      const result = await api<{path:string}>(endpoint(project,'/assets'),'POST',data);
      const path='assets/'+encodeURIComponent(result.path);
      if (rich) editor?.chain().focus().setImage({src:path,alt:file.name}).run();
      else insert('!['+file.name.replace(/[\[\]]/g,'')+']('+path+')\n');
    } catch(error) {setFileError(String(error));}
  }
  async function saveDescription() {
    if (!descriptionDirty || descriptionSaving.current) return;
    descriptionSaving.current = true;
    setSavingDescription(true);
    setDescriptionError('');
    try {
      await onDescribe(description);
      setDescriptionEdit(null);
    } catch (error) {
      setDescriptionError((error as Error).message);
    } finally {
      descriptionSaving.current = false;
      setSavingDescription(false);
    }
  }

  function rename() {
    if (title.trim() && title.trim() !== item.title) onRename(title.trim());
  }

  return <section className={'writer '+(focus?'focused':'')}>
    <div className="editor-tools">
      <div className="tool-row">
        <IconButton label="Undo" onClick={()=>source?document.execCommand('undo'):editor?.chain().focus().undo().run()}><Undo2/></IconButton>
        <IconButton label="Redo" onClick={()=>source?document.execCommand('redo'):editor?.chain().focus().redo().run()}><Redo2/></IconButton>
        <i/>
        <IconButton label="Heading" onClick={()=>source?insert('\n## '):editor?.chain().focus().toggleHeading({level:2}).run()}><Heading2/></IconButton>
        <IconButton label="Bold" onClick={()=>source?insert('**','**'):editor?.chain().focus().toggleBold().run()}><Bold/></IconButton>
        <IconButton label="Italic" onClick={()=>source?insert('*','*'):editor?.chain().focus().toggleItalic().run()}><Italic/></IconButton>
        <IconButton label="Quotation" onClick={()=>source?insert('\n> '):editor?.chain().focus().toggleBlockquote().run()}><Quote/></IconButton>
        <IconButton label="Bulleted list" onClick={()=>source?insert('\n- '):editor?.chain().focus().toggleBulletList().run()}><List/></IconButton>
        <IconButton label="Numbered list" onClick={()=>source?insert('\n1. '):editor?.chain().focus().toggleOrderedList().run()}><ListOrdered/></IconButton>
        <IconButton label="Scene break" onClick={()=>source?insert('\n\n***\n\n'):editor?.chain().focus().setHorizontalRule().run()}><Minus/></IconButton>
        <IconButton label="Link an encyclopedia entry" onClick={()=>setQuery(query===null?'':null)}><Link2/></IconButton>
        <IconButton label="Attach an image" onClick={()=>upload.current?.click()}><ImagePlus/></IconButton>
      </div>
      <div className="tool-row tools-right">
        <IconButton label="Markdown" active={source} onClick={()=>switchMode(mode==='source'?'write':'source')}><Code2/></IconButton>
        <IconButton label="Reading mode" active={mode==='read'} onClick={()=>switchMode(mode==='read'?'write':'read')}><Eye/></IconButton>
        <IconButton label={focus?'Exit focus mode':'Focus mode'} onClick={()=>setFocus(!focus)}>{focus?<Minimize/>:<Maximize/>}</IconButton>
        <IconButton label="Scene context" active={context} onClick={toggleContext}><PanelRight/></IconButton>
        {actions}
      </div>
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden ref={upload} onChange={event=>void asset(event.target.files?.[0])}/>
    </div>

    {query!==null && <div className="popover link-popover">
      <div className="between"><strong>Link an entry</strong><IconButton label="Close links" onClick={()=>setQuery(null)}><X/></IconButton></div>
      <input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search the encyclopedia" autoFocus aria-label="Find encyclopedia entry"/>
      {suggestions.map(entry=><button key={entry.id} className="plain result" onClick={()=>link(entry)}>{entry.title}<small>{entry.meta.category}</small></button>)}
      {!suggestions.length && <p className="muted">No matching entries.</p>}
    </div>}
    {draft.conflict&&<div className="notice conflict"><CircleAlert size={18}/><span>This file changed on disk. Your draft is still here.</span>
      <button onClick={()=>draft.resolve(false)}>Use disk version</button><button className="primary" onClick={()=>draft.resolve(true)}>Keep my draft</button></div>}
    {fileError&&<div className="notice">{fileError}<button onClick={()=>setFileError('')}>Dismiss</button></div>}
    <div className="paper-scroll" style={{'--body-size':font+'px','--paper-width':width+'px','--body-spacing':spacing} as React.CSSProperties}>
      <article className="paper">
        <div className="paper-kicker">{item.kind==='chapter'?'Manuscript chapter':item.kind}</div>
        <input aria-label="Document title" className="paper-title" value={title} onChange={e=>setTitle(e.target.value)} onBlur={rename} onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}}/>
        <div className="paper-rule"><span>✦</span></div>
        {item.kind==='entry' && (mode==='read' ?
          (description&&<section className="entry-description">
            <h2>Short description</h2>
            <p>{description}</p>
          </section>) :
          <section className="entry-description">
            <label htmlFor="entry-description">Short description</label>
            <div className="description-input" data-value={description}>
              <textarea id="entry-description" value={description} readOnly={savingDescription}
                onChange={event=>setDescriptionEdit(event.target.value)} onBlur={()=>void saveDescription()}/>
            </div>
            {descriptionError&&<p className="form-error" role="alert">{descriptionError}</p>}
            {descriptionDirty&&<button type="button" className="secondary" disabled={savingDescription}
              onClick={()=>void saveDescription()}>{savingDescription?'Saving description…':'Save description'}</button>}
          </section>)}
        {item.kind==='entry'&&(mode!=='read'||!!doc?.text.trim())&&<h2 className="entry-notes-heading">Entry notes</h2>}
        {doc && (mode==='read' ? <Readable project={project} text={doc.text} item={item}/> : source ?
          <textarea ref={editable} className="source-editor" aria-label="Markdown manuscript" spellCheck value={doc.text}
            onChange={e=>{draft.change(e.target.value); if(e.target.value.slice(0,e.target.selectionStart).endsWith('[[')) setQuery('');}}
            onSelect={e=>remember(cursorKey,{source:e.currentTarget.selectionStart})} placeholder="Begin here…"/> :
          <EditorContent editor={editor}/>)}
        {!doc&&<p className="muted">{draft.message || 'Opening document…'}</p>}
      </article>
    </div>
    {showMentions&&<div className="popover mention-popover">
      <div className="between"><strong>Mentions in this document</strong><IconButton label="Close mentions" onClick={()=>setShowMentions(false)}><X/></IconButton></div>
      {!matches.length&&<p className="muted">Names and aliases from this universe will appear here.</p>}
      <div className="mention-list">{matches.map(m=><div key={m.start} className="mention"><span>{m.term.startsWith('[[')?project.nodes[m.ids[0]]?.title:m.term}</span>
        {m.ids.map(id=><button key={id} onClick={async()=>{const found=project.nodes[id]; if(found) setSnippet({item:found,text:(await api<Doc>(docPath(project,id))).text.trim() || found.meta.summary || ''});}}>{project.nodes[id]?.title}</button>)}
        {m.ids.length>1&&m.ids.map(id=><button key={'confirm'+id} onClick={()=>link(project.nodes[id],m)}>Link to {project.nodes[id]?.title}</button>)}</div>)}</div>
      {snippet&&<div className="snippet"><strong>{snippet.item.title}</strong><p>{snippet.text.slice(0,360)}</p><button onClick={()=>go(snippet.item.id)}>Open entry</button></div>}
    </div>}
    <footer className="editor-footer">
      <span className={draft.message||descriptionError?'save-status muted':'save-status'}>
        {draft.message||descriptionError?<CircleAlert size={14}/>:<Check size={14}/>}
        {draft.message || (savingDescription?'Saving…':doc?.pending||descriptionDirty?'Unsaved changes':'Saved locally')}</span>
      <span className="word-count">{count(doc?.text || '').toLocaleString()} words <b>·</b> {(doc?.text.length || 0).toLocaleString()} characters</span>
      <button className="plain small" onClick={()=>setShowMentions(!showMentions)}><MessageSquarePlus size={14}/> {matches.length} mentions</button>
      <details className="settings-pop"><summary title="Writing preferences">Aa</summary><div className="popover">
        <label>Font size <input type="range" min="14" max="28" value={font} onChange={e=>{setFont(+e.target.value);remember('font',+e.target.value);}}/></label>
        <label>Page width <input type="range" min="420" max="870" value={width} onChange={e=>{setWidth(+e.target.value);remember('width',+e.target.value);}}/></label>
        <label>Line spacing <input type="range" min="1.25" max="2.4" step=".05" value={spacing} onChange={e=>{setSpacing(+e.target.value);remember('spacing',+e.target.value);}}/></label>
        <label className="line"><input type="checkbox" checked={typewriter} onChange={e=>{setTypewriter(e.target.checked);remember('typewriter',e.target.checked);}}/>Typewriter scrolling</label>
      </div></details>
    </footer>
  </section>;
}
