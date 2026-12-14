import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'

export const dir=fileURLToPath(new URL('../build/books/',import.meta.url))
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export const url='https://www.gutenberg.org/cache/epub/100/pg100.txt'
const pinned='eb61e33cab23dbe712ad57091ded6c7292ba91ac3bb2764f51a3223ec0068fe5'
export async function corpus(){
  await mkdir(dir,{recursive:true})
  let raw
  try {raw=await readFile(dir+'pg100.txt')}
  catch(e) {
    if(e.code!=='ENOENT') throw e
    raw=execFileSync('curl',['-fsSL','--retry','2','--max-time','60',url],{maxBuffer:10000000,windowsHide:true})
    assert.equal(sha(raw),pinned,'Gutenberg edition changed. Check the new source before running.')
    await writeFile(dir+'pg100.txt',raw)
  }
  assert.equal(sha(raw),pinned,'Use the recorded Gutenberg #100 edition')
  const all=raw.toString('utf8').replace(/\r\n?/g,'\n')
  const contents=all.split(/^\*\*\* START OF THE PROJECT GUTENBERG EBOOK .*?\*\*\*$/m)[1]
    .split(/^\*\*\* END OF THE PROJECT GUTENBERG EBOOK .*?\*\*\*$/m)[0]
  const toc=contents.slice(contents.indexOf('Contents')+8,contents.indexOf('\nTHE SONNETS\n'))
    .split('\n').map(l=>l.trim()).filter(Boolean)
  assert.equal(toc.length,44)
  const text=contents.slice(contents.indexOf('\nTHE SONNETS\n')+1).trimEnd()
  const rows=text.split('\n')
  const chapters=[],blocks=[]
  let chunk=[],length=0
  const flush=()=>{
    if(!chunk.length)return
    // A work can end with several blank lines just beyond a chunk boundary.
    // Keep its last verse with them. Pretext counts an empty string as zero
    // lines while Paper gives an empty paragraph one line.
    if(!chunk.some(s=>s.trim())){
      const prior=blocks.pop().split('\n')
      do {chunk.unshift(prior.pop())} while(prior.length && !chunk[0].trim())
      assert.ok(prior.length && chunk[0].trim())
      blocks.push(prior.join('\n'))
    }
    blocks.push(chunk.join('\n'))
    chunk=[]
    length=0
  }
  for(const row of rows){
    if(row===toc[chapters.length]){
      flush()
      chapters.push({name:row,index:blocks.length})
    }
    // Keep one complete chunk below both the PTX1 token limit and the
    // 128-handle Pretext port capacity. End only at source newlines.
    if(chunk.length>=112 || length+row.length+1>3200) flush()
    chunk.push(row)
    length+=row.length+1
  }
  flush()
  assert.deepEqual(chapters.map(c=>c.name),toc)
  assert.equal(blocks.join('\n')===text,true,'Chunk boundaries lost text')
  assert.ok(blocks.every(b=>b.length<=3200 && b.split('\n').length<=112))
  assert.ok(text.endsWith('FINIS'))
  const flow=blocks.map(b=>b.replace(/\s+/g,' ').trim())
  assert.ok(flow.every(s=>s.length>0))
  const words=t=>t.match(/\S+/gu)?.length??0
  const meta={url,edition:'2026-10-17',sha256:pinned,bytes:raw.length,bodySHA256:sha(text),
    characters:[...text].length,words:words(text),lines:rows.length,blank:rows.filter(l=>!l.trim()).length,
    longest:rows.reduce((n,r)=>Math.max(n,r.length),0),blocks:blocks.length,chapters,
    chunksSHA256:sha(JSON.stringify(blocks))}
  assert.equal(words(flow.join(' ')),meta.words)
  return {meta,blocks,flow}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const {meta}=await corpus()
  console.log({...meta,chapters:meta.chapters.length})
}
