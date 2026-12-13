import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowRight, BookOpen, Check, ChevronRight, Download, FileText, GitBranch, ImagePlus, MapPin, Plus, Search, Shuffle, Upload, Waypoints} from 'lucide-react';
import cytoscape from 'cytoscape';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {Dialog,Empty} from './components';
import {Readable} from './editor';
import {NameGenerator} from './naming';
import {api,count,docPath,download,endpoint,ordered,saveBlob,states,type Doc,type Item,type Meta,type Project,type Revision} from './model';

export function Workspace({title,action,children}:{title:string;action?:ReactNode;children:ReactNode}) {
  return <section className="workspace"><header className="between workspace-heading"><h1>{title}</h1>{action}</header>{children}</section>;
}
export function Collection({project,section,go,add,refresh}:{project:Project;section:string;go:(id:string)=>void;add:(kind:string,category?:string)=>void;refresh:()=>Promise<void>}) {
  const [error,setError]=useState('');
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('');
  const [template,setTemplate]=useState(false);
  const [naming,setNaming]=useState(false);
  const [templateError,setTemplateError]=useState('');
  const [includeArchived,setArchived]=useState(false);
  const workbench=section==='Workbench';
  const character=section==='Characters';
  const items=ordered(project).filter(n=>(includeArchived||!n.archived)&&(workbench?['note','task'].includes(n.kind):n.kind==='entry')&&
    (!character||n.meta.category==='Characters')&&(!category||n.meta.category===category)&&
    (n.title+' '+(n.meta.aliases||[]).join(' ')).toLowerCase().includes(query.toLowerCase()));
  return <Workspace title={section} action={<div className="line">
    {workbench?<button onClick={()=>setNaming(true)}><Shuffle size={16}/> Name generator</button>:<button onClick={()=>setTemplate(true)}>Categories</button>}
    <button className="primary" onClick={()=>add(workbench?'note':'entry',character?'Characters':category||undefined)}><Plus size={16}/> {workbench?'Add note or task':'New entry'}</button>
  </div>}>
    <div className="filters"><label className="search-field"><Search size={16}/><input aria-label="Filter entries" placeholder={workbench?'Find a note or task':'Find an entry'} value={query} onChange={e=>setQuery(e.target.value)}/></label>
      {!workbench&&!character&&<select aria-label="Filter category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">All categories</option>{Object.keys(project.categories).map(k=><option key={k}>{k}</option>)}</select>}
      <label className="line"><input type="checkbox" checked={includeArchived} onChange={e=>setArchived(e.target.checked)}/>Include archive</label>
    </div>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {!items.length?<Empty title={workbench?'Your workbench is clear':'No matching entries'}/>:<div className="card-grid">{items.map(node=><article key={node.id} className="surface item-card">
      <span className="eyebrow">{node.archived?'Archived':node.meta.category||(node.kind==='task'?(node.meta.done?'Completed task':'Open task'):'Inbox')}</span>
      <button className="plain card-title" onClick={()=>go(node.id)}>{node.title}<ChevronRight size={17}/></button>
      {node.meta.summary&&<p>{node.meta.summary}</p>}
      {node.meta.canon&&<span className="chip">{node.meta.canon}</span>}
      {node.kind==='task'&&<label className="line"><input type="checkbox" checked={!!node.meta.done} onChange={async e=>{
        try{await api(endpoint(project,'/nodes/'+node.id),'PATCH',{meta:{done:e.target.checked}});await refresh();}catch(error){setError((error as Error).message);}
      }}/>Done</label>}
    </article>)}</div>}
    {naming&&<NameGenerator project={project} go={go} refresh={refresh} onClose={()=>setNaming(false)}/>}
    {template&&<Dialog title="Category and field template" onClose={()=>setTemplate(false)}>
      <form className="form" onSubmit={async e=>{
        e.preventDefault();const form=new FormData(e.currentTarget);try{
          await api(endpoint(project,'/categories'),'POST',{title:form.get('title'),fields:String(form.get('fields')||'').split('\n').map(s=>s.trim()).filter(Boolean)});
          await refresh();setTemplate(false);
        }catch(error){setTemplateError((error as Error).message);}
      }}>
        <label className="field">Existing template<select defaultValue="" onChange={e=>{
          const form=e.target.form!;
          (form.elements.namedItem('title') as HTMLInputElement).value=e.target.value;
          (form.elements.namedItem('fields') as HTMLTextAreaElement).value=(project.categories[e.target.value]||[]).join('\n');
        }}><option value="">Create a category</option>{Object.keys(project.categories).map(k=><option key={k}>{k}</option>)}</select></label>
        <label className="field">Category name<input name="title" required autoFocus/></label>
        <label className="field">Custom fields, one per line<textarea name="fields" rows={6}/></label>
        {templateError&&<p className="form-error">{templateError}</p>}<div className="form-actions"><button className="primary">Save template</button></div>
      </form>
    </Dialog>}
  </Workspace>;
}

export function Timeline({project,go,add}:{project:Project;go:(id:string)=>void;add:()=>void}) {
  const [sort,setSort]=useState('story_order');
  const [lane,setLane]=useState('');
  const [layout,setLayout]=useState('List');
  const events=ordered(project).filter(n=>n.kind==='event'&&!n.archived);
  const lanes=Array.from(new Set(events.map(n=>n.meta.timeline).filter(Boolean)));
  const visible=events.filter(n=>!lane||n.meta.timeline===lane).sort((a,b)=>(a.meta[sort]??Infinity)-(b.meta[sort]??Infinity));
  return <Workspace title="Timeline" action={<button className="primary" onClick={add}><Plus size={16}/> New event</button>}>
    <div className="filters"><select aria-label="Timeline order" value={sort} onChange={e=>setSort(e.target.value)}><option value="story_order">Historical order</option><option value="narrative_order">Reader order</option></select>
      <select aria-label="Parallel timelines" value={lane} onChange={e=>setLane(e.target.value)}><option value="">All timelines</option>{lanes.map(l=><option key={l}>{l}</option>)}</select>
      <select aria-label="Timeline layout" value={layout} onChange={e=>setLayout(e.target.value)}><option>List</option><option>Track</option></select>
      <button onClick={()=>saveBlob(new Blob([JSON.stringify(visible,null,2)],{type:'application/json'}),'timeline.json')}><Download size={15}/>Export</button></div>
    {visible.length?<ol className={'timeline '+(layout==='Track'?'horizontal':'')}>{visible.map(n=><li key={n.id}>
      <button className="plain timeline-card" onClick={()=>go(n.id)}><span className="eyebrow">{n.meta.date||'Undated'} {n.meta.certainty&&'· '+n.meta.certainty}</span>
        <strong>{n.title}</strong><small>{n.meta.timeline||'World history'}{n.meta.story_end!=null?' · ends at '+n.meta.story_end:''}</small></button>
    </li>)}</ol>:<Empty title="No events on this timeline"/>}
  </Workspace>;
}

export function Plot({project,go,add,move}:{project:Project;go:(id:string)=>void;add:(kind:string)=>void;move:(id:string,parent:string|null,before?:string)=>Promise<void>}) {
  const [layout,setLayout]=useState('Corkboard');
  const [book,setBook]=useState('');
  const [drag,setDrag]=useState('');
  const [error,setError]=useState('');
  function inBook(node:Item) {
    if(!book)return true;
    let id=node.parent;
    while(id){if(id===book)return true;id=project.nodes[id]?.parent;}
    return false;
  }
  const beats=ordered(project).filter(n=>!n.archived&&['chapter','scene'].includes(n.kind)&&inBook(n));
  const threads=ordered(project).filter(n=>!n.archived&&n.kind==='thread');
  const books=ordered(project).filter(n=>!n.archived&&n.kind==='book');
  return <Workspace title="Plot" action={<button className="primary" onClick={()=>add(layout==='Lanes'?'thread':'scene')}><Plus size={16}/> {layout==='Lanes'?'New thread':'New scene'}</button>}>
    <div className="filters"><select aria-label="Plot view" value={layout} onChange={e=>setLayout(e.target.value)}><option>Corkboard</option><option>Lanes</option></select>
      <select aria-label="Book" value={book} onChange={e=>setBook(e.target.value)}><option value="">All books</option>{books.map(x=><option value={x.id} key={x.id}>{x.title}</option>)}</select>
      <span className="muted">{threads.filter(n=>n.meta.status!=='Resolved').length} open threads</span>
    </div>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {layout==='Corkboard'?<div className="card-grid">{beats.map(n=><article className="surface item-card plot-card" key={n.id} draggable onDragStart={e=>{
      setDrag(n.id);e.dataTransfer.setData('text/plain',n.id);
    }} onDragEnd={()=>setDrag('')} onDragOver={e=>{if(drag&&drag!==n.id)e.preventDefault();}} onDrop={e=>{
      e.preventDefault();if(drag&&drag!==n.id)void move(drag,n.parent,n.id).catch(error=>setError(error.message));setDrag('');
    }}>
      <div className="between"><span className="eyebrow">{n.kind}</span><span className="badge">{n.meta.status||states[0]}</span></div>
      <button className="plain card-title" onClick={()=>go(n.id)}>{n.title}<ChevronRight size={17}/></button>
      {n.meta.synopsis&&<p>{n.meta.synopsis}</p>}
      <div className="chips">{[n.meta.pov,n.meta.location].filter(x=>project.nodes[x]).map(x=><button className="chip" key={x} onClick={()=>go(x)}>{project.nodes[x].title}</button>)}</div>
    </article>)}</div>:
      <div className="table-scroll"><table><thead><tr><th>Plot thread</th>{beats.map(n=><th key={n.id}><button className="plain" onClick={()=>go(n.id)}>{n.title}</button></th>)}</tr></thead>
        <tbody>{threads.map(thread=><tr key={thread.id}><th><button className="plain" onClick={()=>go(thread.id)}>{thread.title}</button></th>{beats.map(node=>{
          const linked=(node.meta.threads||[]).includes(thread.id);
          return <td key={node.id}><button aria-label={(linked?'Remove ':'Link ')+thread.title+' in '+node.title} onClick={async()=>{
            const links=new Set<string>(node.meta.threads||[]);if(!links.delete(thread.id))links.add(thread.id);
            try{await api(endpoint(project,'/nodes/'+node.id),'PATCH',{meta:{threads:[...links]}});go(node.id);}catch(e){setError((e as Error).message);}
          }}>{linked?<Check size={16}/>:<Plus size={16}/>}</button></td>;
        })}</tr>)}</tbody></table></div>}
    {!beats.length&&<Empty title="Add a chapter or scene to begin plotting"/>}
  </Workspace>;
}

export function Relationships({project,go,refresh}:{project:Project;go:(id:string)=>void;refresh:()=>Promise<void>}) {
  const graph=useRef<HTMLDivElement>(null);
  const [filter,setFilter]=useState('');
  const [view,setView]=useState('All relationships');
  const [period,setPeriod]=useState('');
  const [book,setBook]=useState('');
  const [culture,setCulture]=useState('');
  const [character,setCharacter]=useState('');
  const [adding,setAdding]=useState(false);
  const [error,setError]=useState('');
  const entries=ordered(project).filter(n=>!n.archived&&n.kind==='entry');
  const types=Array.from(new Set(project.relationships.map(x=>x.type)));
  const edges=project.relationships.filter(x=>project.nodes[x.from]&&!project.nodes[x.from].archived&&project.nodes[x.to]&&!project.nodes[x.to].archived&&
    (!filter||x.type===filter)&&(!book||x.book===book)&&(!culture||x.culture===culture)&&(!character||x.from===character||x.to===character)&&
    (view==='Family tree'?/parent|child|ancestor|descendant|married|sibling/i.test(x.type):view==='Political network'?/allied|enemy|war|rules|member|treaty|influenced/i.test(x.type):true)&&
    (period===''||((x.start===null||x.start<=+period)&&(x.end===null||x.end>=+period))));
  const key=JSON.stringify(edges);
  useEffect(()=>{
    if(!graph.current||!edges.length)return;
    const ids=new Set(edges.flatMap(x=>[x.from,x.to]));
    const cy=cytoscape({
      container:graph.current,
      elements:[
        ...entries.filter(x=>ids.has(x.id)).map(x=>({data:{id:x.id,label:x.title}})),
        ...edges.map(x=>({data:{id:x.id,source:x.from,target:x.to,label:x.type,directed:x.directed?'yes':'no'}})),
      ],
      style:[
        {selector:'node',style:{'background-color':'#557462','label':'data(label)','font-size':14,'color':'#46584d','text-margin-y':7,'text-valign':'bottom','border-width':2,'border-color':'#b9c9b8'}},
        {selector:'edge',style:{'curve-style':'bezier','width':1.4,'line-color':'#a0a391','label':'data(label)','font-size':11,'color':'#626b60','text-background-opacity':1,'text-background-color':'#faf8f2','text-background-padding':'4px'}},
        {selector:'edge[directed="yes"]',style:{'target-arrow-shape':'triangle','target-arrow-color':'#879887'}},
      ],layout:{name:view==='Family tree'?'breadthfirst':'cose',animate:false,padding:55},
      minZoom:.25,maxZoom:2.2,
    });
    cy.on('tap','node',event=>go(event.target.id()));
    const resize=new ResizeObserver(()=>{cy.resize();cy.fit(undefined,45);});
    resize.observe(graph.current);
    return()=>{resize.disconnect();cy.destroy();};
  },[key,view,entries.map(x=>x.id+x.title).join(),go]);
  const options=entries.map(e=><option value={e.id} key={e.id}>{e.title}</option>);
  return <Workspace title="Relationships" action={<button className="primary" disabled={entries.length<2} onClick={()=>setAdding(true)}><Plus size={16}/> Add relationship</button>}>
    <div className="filters"><select aria-label="Relationship view" value={view} onChange={e=>setView(e.target.value)}><option>All relationships</option><option>Family tree</option><option>Political network</option></select>
      <select aria-label="Relationship type" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All types</option>{types.map(t=><option key={t}>{t}</option>)}</select>
      <select aria-label="Filter by character" value={character} onChange={e=>setCharacter(e.target.value)}><option value="">Any entry</option>{options}</select>
      <select aria-label="Filter by book" value={book} onChange={e=>setBook(e.target.value)}><option value="">Any book</option>{ordered(project).filter(n=>n.kind==='book'&&!n.archived).map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select>
      <input placeholder="Culture" aria-label="Culture" value={culture} onChange={e=>setCulture(e.target.value)}/><input className="short-input" type="number" placeholder="Period" aria-label="Historical position" value={period} onChange={e=>setPeriod(e.target.value)}/>
      <button onClick={()=>saveBlob(new Blob([JSON.stringify(edges,null,2)],{type:'application/json'}),'relationships.json')}><Download size={16}/>Export</button>
    </div>
    {edges.length?<><div className="network" ref={graph}/><div className="surface">{edges.map(edge=><div className="between connection" key={edge.id}>
      <button className="plain" onClick={()=>go(edge.from)}>{project.nodes[edge.from].title}</button><span>{edge.type} {edge.directed?'→':'↔'}</span><button className="plain" onClick={()=>go(edge.to)}>{project.nodes[edge.to].title}</button>
      <button onClick={async()=>{if(confirm('Remove this relationship?')){try{await api(endpoint(project,'/relationships/'+edge.id),'DELETE');await refresh();}catch(e){setError((e as Error).message);}}}}>Remove</button>
    </div>)}</div></>:<Empty title="No relationships in this view"><GitBranch size={16}/></Empty>}
    {error&&!adding&&<p role="alert" className="form-error">{error}</p>}
    {adding&&<Dialog title="Add relationship" onClose={()=>setAdding(false)}><form className="form" onSubmit={async e=>{
      e.preventDefault();const form=new FormData(e.currentTarget);const fields=Object.fromEntries(form);
      try{await api(endpoint(project,'/relationships'),'POST',{
        ...fields,directed:form.has('directed'),start:fields.start?Number(fields.start):null,end:fields.end?Number(fields.end):null,
      });await refresh();setError('');setAdding(false);}catch(error){setError((error as Error).message);}
    }}>
      <label className="field">From<select name="source">{options}</select></label><label className="field">To<select name="target" defaultValue={entries[1]?.id}>{options}</select></label>
      <label className="field">Relationship<input name="type" placeholder="Allied with" required/></label><label className="line"><input type="checkbox" name="directed" defaultChecked/>Directed relationship</label>
      <div className="line"><label className="field">Start position<input name="start" type="number"/></label><label className="field">End position<input name="end" type="number"/></label></div>
      <label className="field">Book<select name="book"><option value="">Universe-wide</option>{ordered(project).filter(n=>n.kind==='book'&&!n.archived).map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label>
      <label className="field">Culture<input name="culture"/></label>
      {error&&<p role="alert" className="form-error">{error}</p>}<div className="form-actions"><button className="primary">Save relationship</button></div>
    </form></Dialog>}
  </Workspace>;
}

type Point = {id:string; name:string; x:number; y:number; entry?:string; layer:string};
export function Maps({project,go,refresh}:{project:Project;go:(id:string)=>void;refresh:()=>Promise<void>}) {
  const [selected,setSelected]=useState('');
  const [error,setError]=useState('');
  const [placing,setPlacing]=useState(false);
  const [draft,setDraft]=useState<{x:number;y:number}|null>(null);
  const [layer,setLayer]=useState('');
  const [distance,setDistance]=useState('');
  const [measuring,setMeasuring]=useState(false);
  const [first,setFirst]=useState<L.LatLng|null>(null);
  const mapNode=ordered(project).find(n=>n.kind==='map'&&n.id===selected&&!n.archived)||ordered(project).find(n=>n.kind==='map'&&!n.archived);
  const list=ordered(project).filter(n=>n.kind==='map'&&!n.archived);
  const markers:Point[]=mapNode?.meta.markers||[];
  const canvas=useRef<HTMLDivElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const geo=useRef<HTMLInputElement>(null);
  const click=useRef<(p:L.LatLng)=>void>(()=>{});
  const goRef=useRef(go);
  goRef.current=go;
  const [scale,setScale]=useState<number|null>(null);
  const activeScale=scale??mapNode?.meta.scale??1;
  click.current=point=>{
    if(placing){setDraft({x:point.lng,y:point.lat});setPlacing(false);}
    if(measuring){
      if(!first){setFirst(point);setDistance('Choose the second point');}
      else {setDistance((Math.hypot(point.lat-first.lat,point.lng-first.lng)*activeScale).toFixed(2)+' '+(mapNode?.meta.unit||'units'));setFirst(null);setMeasuring(false);}
    }
  };
  useEffect(()=>{
    if(!canvas.current||!mapNode?.meta.image)return;
    const width=mapNode.meta.width||1000,height=mapNode.meta.height||700;
    const bounds=L.latLngBounds([0,0],[height,width]);
    const map=L.map(canvas.current,{crs:L.CRS.Simple,minZoom:-7,maxZoom:4,attributionControl:false});
    L.imageOverlay(endpoint(project,'/assets/'+encodeURIComponent(mapNode.meta.image)),bounds).addTo(map);
    map.fitBounds(bounds);
    for(const point of markers.filter(p=>!layer||p.layer===layer)){
      const mark=L.circleMarker([point.y,point.x],{radius:7,color:'#fff5da',weight:2,fillColor:'#537662',fillOpacity:1}).addTo(map);
      const label=document.createElement('span');label.textContent=point.name;mark.bindTooltip(label);
      if(point.entry)mark.on('click',()=>goRef.current(point.entry!));
    }
    const features=(mapNode.meta.geo||null) as Parameters<typeof L.geoJSON>[0];
    if(features)L.geoJSON(features,{style:{color:'#d2ab5d',weight:3}}).addTo(map);
    map.on('click',e=>click.current(e.latlng));
    const observer=new ResizeObserver(()=>map.invalidateSize());observer.observe(canvas.current);
    return()=>{observer.disconnect();map.remove();};
  },[project.id,mapNode?.id,mapNode?.updated,layer]);
  async function patch(meta:Meta) {
    if(!mapNode)return;
    await api(endpoint(project,'/nodes/'+mapNode.id),'PATCH',{meta});await refresh();
  }
  async function addMap(image?:File) {
    if(!image)return;
    try {
      const bitmap=await createImageBitmap(image);
      const width=bitmap.width,height=bitmap.height;bitmap.close();
      const form=new FormData();form.append('file',image);
      const attachment=await api<{path:string}>(endpoint(project,'/assets'),'POST',form);
      const item=await api<Item>(endpoint(project,'/nodes'),'POST',{title:image.name.replace(/\.[^.]+$/,''),kind:'map',meta:{image:attachment.path,width,height,markers:[]}});
      setSelected(item.id);setScale(null);await refresh();
    }catch(error){setError((error as Error).message);}
  }
  return <Workspace title="Maps" action={<button className="primary" onClick={()=>file.current?.click()}><ImagePlus size={17}/> Add map</button>}>
    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden ref={file} onChange={e=>void addMap(e.target.files?.[0])}/>
    <input type="file" accept=".json,.geojson" hidden ref={geo} onChange={async e=>{
      try{
        const value=JSON.parse(await e.target.files![0].text());
        if(value.type!=='FeatureCollection'||!Array.isArray(value.features))throw new Error('Choose a GeoJSON FeatureCollection.');
        const points:Point[]=[];const other=[];
        for(const feature of value.features){
          const coordinate=feature.geometry?.coordinates;
          if(feature.geometry?.type==='Point'&&coordinate?.length>=2&&coordinate.every(Number.isFinite))points.push({
            id:crypto.randomUUID(),name:String(feature.properties?.name||'Marker'),layer:String(feature.properties?.layer||'General'),x:coordinate[0],y:coordinate[1],
            entry:project.nodes[feature.properties?.entry]?feature.properties.entry:undefined,
          });
          else other.push(feature);
        }
        await patch({markers:[...markers,...points],geo:{type:'FeatureCollection',features:other}});
      }catch(error){setError((error as Error).message);}finally{e.target.value='';}
    }}/>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {!mapNode?<Empty title="Add a map of your world"><p>Use a PNG, JPEG, or WebP to place locations and measure journeys.</p></Empty>:<>
      <div className="filters"><select aria-label="Active map" value={mapNode.id} onChange={e=>{setSelected(e.target.value);setScale(null);setLayer('');}}>{list.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select>
        <select aria-label="Map layer" value={layer} onChange={e=>setLayer(e.target.value)}><option value="">All layers</option>{Array.from(new Set(markers.map(p=>p.layer))).map(name=><option key={name}>{name}</option>)}</select>
        <button onClick={()=>{setPlacing(true);setMeasuring(false);}}><MapPin size={16}/>{placing?'Click the map':'Place marker'}</button>
        <button onClick={()=>{setMeasuring(true);setPlacing(false);setFirst(null);setDistance('Choose two points');}}><Waypoints size={16}/>Measure</button>
        <button onClick={()=>geo.current?.click()}><Upload size={15}/>GeoJSON</button>
        <button onClick={()=>saveBlob(new Blob([JSON.stringify({type:'FeatureCollection',features:[
          ...(mapNode.meta.geo?.features||[]),...markers.map(p=>({type:'Feature',geometry:{type:'Point',coordinates:[p.x,p.y]},properties:{name:p.name,layer:p.layer,entry:p.entry}})),
        ]},null,2)],{type:'application/geo+json'}),mapNode.title+'.geojson')}><Download size={15}/>Export</button>
      </div>
      <div className="map" ref={canvas}/>
      <div className="filters"><label className="line">Scale per pixel <input aria-label="Scale per pixel" className="short-input" type="number" min=".000001" step="any" value={activeScale} onChange={e=>setScale(+e.target.value)}/></label>
        <button disabled={scale===null||activeScale<=0} onClick={()=>void patch({scale:activeScale}).then(()=>setScale(null)).catch(e=>setError(e.message))}>Save scale</button><span>{distance}</span></div>
      <div className="chips">{markers.filter(p=>!layer||p.layer===layer).map(p=>p.entry&&<button className="chip" key={p.id} onClick={()=>go(p.entry!)}>{p.name}</button>)}</div>
    </>}
    {draft&&<Dialog title="Place marker" onClose={()=>setDraft(null)}><form className="form" onSubmit={async e=>{
      e.preventDefault();const data=new FormData(e.currentTarget);
      try{await patch({markers:[...markers,{...draft,id:crypto.randomUUID(),name:String(data.get('name')),entry:String(data.get('entry')),layer:String(data.get('layer')||'General')}]});setDraft(null);}
      catch(error){setError((error as Error).message);}
    }}>
      <label className="field">Marker name<input name="name" required autoFocus/></label><label className="field">Layer<input name="layer" placeholder="General"/></label>
      <label className="field">Linked entry or manuscript section<select name="entry"><option value="">None</option>{ordered(project).filter(n=>!n.archived&&['entry','event','chapter','scene'].includes(n.kind)).map(n=><option value={n.id} key={n.id}>{n.title}</option>)}</select></label>
      <div className="form-actions"><button className="primary">Save marker</button></div>
    </form></Dialog>}
  </Workspace>;
}
