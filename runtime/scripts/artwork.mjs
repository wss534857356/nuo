// Tiny, deterministic raster assets for the examples. No browser dependency.
import { crc32, deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
function int(n) {const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
function chunk(t,bytes) {
  const data=Buffer.concat([Buffer.from(t),bytes])
  return Buffer.concat([int(bytes.length),data,int(crc32(data))])
}
function asset(app,name,w,h,pixel) {
  const pixels = Buffer.alloc(h*(4*w+1))
  for(let j=0;j<h;j++)for(let i=0;i<w;i++)
    pixels.writeUInt32BE(pixel(i,j)??0,j*(4*w+1)+i*4+1)
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([int(w),int(h),Buffer.from([8,6,0,0,0])])),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))])
  const base=new URL('../../example/react/'+app+'/assets/',import.meta.url)
  mkdirSync(base,{recursive:true})
  writeFileSync(new URL(name+'.png',base),png)
}
asset('whiteboard','mark',148,168,(i,j)=>{
  const x=i/4,y=j/4
  if(x>=8 && y>=3+(x-8)*9/29 && y<32+(x-8)*9/29) return x>=22 && y<x-14.6?0xffb564ff:0x153f38ff
  if(x<27 && y>=9-x/3 && y<39-x/3)return 0x9bd7bfff
})
asset('pomodoro','cloud',32,9,(x,y)=>{
  if(y>=[7,7,7,5,5,5,5,5,5,3,3,3,3,1,1,0,0,0,0,0,2,2,5,5,5,5,5,6,6,6,8,8][x]) return 0xfffef6ff
})
asset('pomodoro','birds',34,14,(x,y)=>{
  for(const [a,b,s] of [[0,1,1],[16,8,.8],[26,0,.65]]){
    const u=Math.floor((x-a)/s),v=Math.floor((y-b)/s)
    if(u>=0&&u<12&&v===[0,0,0,1,1,2,2,1,1,0,0,0][u])return 0xa4785aff
  }
})
