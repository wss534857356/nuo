import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
for(const [label,rounds,targets] of [['phases','3','probe,probeSkia'],['diff','4','plain,diff']]){
  const env={...process.env,LABEL:label,ROUNDS:rounds,TARGETS:targets,CASES:'drag1000,update1000,animation'}
  for(const name of label==='phases'?['run.mjs','phases.mjs']:['run.mjs']){
    execFileSync(process.execPath,[fileURLToPath(new URL(name,import.meta.url))],{env,stdio:'inherit',windowsHide:true})
  }
}
