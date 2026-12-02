import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {root,local,backendEnv} from './common.mjs';
const backend=path.join(root,'backend');
const pidFile=path.join(local,'backend.pid');
if(fs.existsSync(pidFile)){
 const pid=Number(fs.readFileSync(pidFile,'utf8'));
 try{process.kill(pid,0);console.log('Backend process already exists.');process.exit(0)}catch{fs.unlinkSync(pidFile)}
}
const log=fs.openSync(path.join(local,'backend.log'),'a',0o600);
const child=spawn(process.execPath,['--import','tsx','src/index.ts'],{cwd:backend,detached:true,stdio:['ignore',log,log],env:{...process.env,...backendEnv()}});
child.unref();fs.closeSync(log);fs.writeFileSync(pidFile,String(child.pid),{mode:0o600});
console.log('Backend starting in background.');
