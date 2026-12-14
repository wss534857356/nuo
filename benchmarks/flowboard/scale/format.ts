export const colors = ['#317968','#f29c48','#6375ca','#cf4855']
export function linePath(v:Int32Array){
  let path=''
  for(let i=0; i<v.length; i+=5) path+='M'+v[i]+' '+v[i+1]+'L'+v[i+2]+' '+v[i+3]
  return path
}
