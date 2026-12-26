import {useEffect,useState} from 'react';
import {CloudUpload,Download,FolderOpen} from 'lucide-react';
import {Dialog} from './components';
import {api,endpoint,saveBlob,store,type Project} from './model';
import {android,saveAndroid} from './mobile';

type Drive = {target:string;available:boolean;automatic:boolean;last_success:string|null;last_error:string|null;filename:string|null;folder_id:string|null};
export type BackupInfo = {root:string;backup_folder:string;mirror:string;drive:Drive;archives:{name:string;size:number;modified:number}[]};

export async function saveArchive(project:Project,name:string) {
  const response=await fetch(endpoint(project,'/backup/'+name));
  if(!response.ok)throw new Error('Cannot open the local backup. Try again in Settings.');
  const filename=(project.title.replace(/[\\/:*?"<>|]/g,'_').slice(0,100)||'Universe')+' - '+name.split('-')[0]+'.tiroma';
  const file=await response.blob();
  if(android)await saveAndroid(file,filename);
  else saveBlob(file,filename);
}

async function waitForDrafts(project:Project) {
  const pending=()=>Object.keys(project.nodes).some(id=>store('draft:'+project.id+':'+id,{pending:false}).pending);
  for(let i=0;i<30&&pending();i++)await new Promise(resolve=>setTimeout(resolve,100));
  if(pending())throw new Error('An edit is still unsaved. Resolve any editing conflicts and wait for “Saved locally” before syncing.');
}

export function DriveReceipt({drive}:{drive:Drive}){
  if(!drive.last_success)return null;
  return <div className="drive-receipt">
    <p>Last Drive backup · {new Date(drive.last_success).toLocaleString()}</p>
    {drive.filename&&<code>{drive.filename}</code>}
    {drive.folder_id&&/^[a-zA-Z0-9_-]+$/.test(drive.folder_id)&&<a href={'https://drive.google.com/drive/folders/'+drive.folder_id} target="_blank" rel="noreferrer">Open backup folder in Google Drive</a>}
  </div>;
}

export function DriveDialog({project,close,openImport}:{project:Project;close:()=>void;openImport:()=>void}){
  const [info,setInfo]=useState<BackupInfo>();
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const backup=endpoint(project,'/backup');
  const path=endpoint(project,'/drive');
  const drive=info?.drive;
  useEffect(()=>{void api<BackupInfo>(backup).then(setInfo).catch(e=>setError(e.message));},[backup]);
  async function run(action:'connect'|'sync'|'download'|'disconnect'){
    setBusy(true);setError('');setMessage('');
    try{
      if(action==='disconnect'){
        await api(path,'DELETE');
        setMessage('Disconnected. Existing backups remain on Drive.');
      }else if(action==='connect'){
        setMessage('Finish signing in with Google in the browser on this computer. Then return here.');
        await api(path+'/connect','POST');
        setMessage('Connected. Choose Upload backup to send this universe.');
      }else{
        setMessage('Checking local saves…');
        await waitForDrafts(project);
        if(action==='download'){
          const {name}=await api<{name:string}>(backup,'POST');
          await saveArchive(project,name);
          setMessage(android?'Choose Drive in the Android file picker and tap Save. Check the file in Drive after upload.':'Local copy prepared. Upload it to your chosen folder in Google Drive.');
        }else{
          setMessage('Uploading the latest saved version…');
          const result=await api<Drive>(path,'POST');
          setMessage(result.last_error?'':'Backup uploaded to Google Drive.');
        }
      }
      setInfo(await api<BackupInfo>(backup));
    }catch(e){setError((e as Error).message);setMessage('');}
    finally{setBusy(false);}
  }
  return <Dialog title="Sync with Google Drive" onClose={close}>
    <div className="form drive-form">
      <p>Save <strong>{project.title}</strong> as a dated .tiroma backup, including notes, attachments and history. To bring changes back, import the new file as a separate copy.</p>
      {android?<p>Choose <strong>Drive</strong> in the file picker, then choose a folder. If Drive is missing, save to Downloads and upload the file from the Drive app.</p>:drive&&<>
        <div className="drive-target"><FolderOpen size={18}/><div>
          <strong>{drive.automatic?drive.target:'My Drive → Tiróma Studio Backups'}</strong>
          <p>{drive.automatic?'Automatic backup copies are enabled.':drive.target?'Connected for manual uploads.':'Destination after connecting'}</p>
        </div></div>
        <DriveReceipt drive={drive}/>
        {!drive.target&&(drive.available?
          <p>Connect through rclone on this computer. Google will ask for access to files used by rclone. Connecting alone sends no project data.</p>:
          <p>Install <a href="https://rclone.org/install/" target="_blank" rel="noreferrer">rclone</a> on this computer for direct uploads, or download the backup and upload it yourself.</p>)}
      </>}
      {message&&<p role="status">{message}</p>}
      {(error||drive?.last_error)&&<p role="alert" className="form-error">{error||drive?.last_error}</p>}
      {info&&<div className="line">
        {android?<button className="primary" disabled={busy} onClick={()=>void run('download')}><CloudUpload size={16}/> Save to Drive or device</button>:<>
          {(drive?.available||drive?.target)&&<button className="primary" disabled={busy} onClick={()=>void run(drive?.target?'sync':'connect')}><CloudUpload size={16}/>{drive?.target?'Upload backup':'Connect Google Drive'}</button>}
          <button disabled={busy} onClick={()=>void run('download')}><Download size={16}/> Download backup</button>
        </>}
      </div>}
      <div className="between"><button className="plain secondary" disabled={busy} onClick={()=>{close();openImport();}}>Import a backup</button>
        {!android&&drive?.target&&!drive.automatic&&<button disabled={busy} className="plain muted" onClick={()=>{if(confirm('Disconnect this universe from Drive? Your backups will stay on Drive.'))void run('disconnect');}}>Disconnect</button>}</div>
    </div>
  </Dialog>;
}
