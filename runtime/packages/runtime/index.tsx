import { createContext, useContext, useSyncExternalStore } from 'react'
export type Services = {
  now():number
  load():string
  save(value:string):void
  ring():void
  scheduleBell(deadline:number|null):void
  report(message:string):void
  onWake(listener:()=>void):()=>void
}
type Environment = {
  services:Services
  get:()=>{width:number;height:number}
  subscribe:(listener:()=>void)=>()=>void
}
export const Platform = createContext<Environment|null>(null)
function usePlatform(){
  const current = useContext(Platform)
  if(!current) throw Error('Component outside Paper application')
  return current
}
export function useServices(){return usePlatform().services}
export function useViewport(){
  const platform = usePlatform()
  return useSyncExternalStore(platform.subscribe,platform.get,platform.get)
}
