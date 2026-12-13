import {defineConfig} from '@playwright/test';
import {existsSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const storage = mkdtempSync(join(tmpdir(),'tiroma-playwright-'));
const venv = fileURLToPath(new URL(process.platform==='win32'?'../.venv/Scripts/python.exe':'../.venv/bin/python',import.meta.url));
const python = process.env.TIROMA_TEST_PYTHON || (existsSync(venv)?venv:'python');
export default defineConfig({
  testDir:'./tests',
  fullyParallel:false,
  workers:1,
  use:{
    baseURL:'http://127.0.0.1:18765',
    launchOptions:process.env.TIROMA_CHROMIUM?{executablePath:process.env.TIROMA_CHROMIUM}:undefined,
  },
  webServer:{
    command:'"'+python+'" -m studio --port 18765',
    cwd:'..',
    env:{TIROMA_HOME:storage,TIROMA_BACKUP_MIRROR:'',TIROMA_DRIVE_REMOTE:''},
    url:'http://127.0.0.1:18765',
    timeout:20000,
  },
});
