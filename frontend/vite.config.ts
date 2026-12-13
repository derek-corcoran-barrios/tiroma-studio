import {readFileSync, readdirSync} from 'node:fs';
import {defineConfig} from 'vite';

export default defineConfig({
  build:{outDir:'../studio/web',emptyOutDir:true},
  plugins:[{
    name:'bundled-license-notices',
    generateBundle() {
      const lock=JSON.parse(readFileSync(new URL('./package-lock.json',import.meta.url),'utf8'));
      const notices=['Licenses for third-party dependencies distributed with Tiróma Studio'];
      for (const [location, metadata] of Object.entries(lock.packages) as [string,{dev?:boolean;version?:string}][]) {
        if (!location || metadata.dev) continue;
        const folder=new URL('./'+location+'/',import.meta.url);
        for (const entry of readdirSync(folder,{withFileTypes:true})) {
          if (!entry.isFile() || !/^(?:licen[sc]e|notice|copying)(?:[. _-]|$)/i.test(entry.name)) continue;
          notices.push(location.split('node_modules/').pop()+' '+metadata.version+' / '+entry.name+'\n\n'+readFileSync(new URL(entry.name,folder),'utf8').trim());
        }
      }
      this.emitFile({type:'asset',fileName:'THIRD_PARTY_NOTICES.txt',source:notices.join('\n\n'+'='.repeat(64)+'\n\n')+'\n'});
    },
  }],
});
