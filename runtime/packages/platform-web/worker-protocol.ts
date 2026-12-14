import type { Presentation } from '@nuo/protocol'
import type { AppMeta, DragPatch, HostEvent, HostFrame } from '@nuo/runtime/host'
import type { BitmapFrame } from './worker-raster.ts'

export type Environment = {
  width:number; height:number; density:number; font:string; locale:string; textEpoch:number
}

// Only structured-clone data crosses this channel. The Worker is the sole
// owner of the React root, the wasm instance, callbacks, and retained scenes.
export type WorkerScript={url:string}|{source:string}
export type ToWorker =
  | {type:'boot';core:string;app:WorkerScript}
  | {type:'connect';env:Environment;saved:string;reduced:boolean}
  | {type:'transparency';reduced:boolean}
  | {type:'drawing';script:WorkerScript;binary:string}
  | {type:'event';seq:number;event:HostEvent;env?:Environment}
  | {type:'ack';id:number;error?:string}

export type ToMain =
  | {type:'ready'}
  | {type:'mount';meta:AppMeta}
  | {type:'drawing'}
  | {type:'frame';seq:number;frame:HostFrame}
  | {type:'move';seq:number}
  | {type:'patch';patch:DragPatch}
  | {type:'bitmap';id:number;token:number;expires:number;data:Presentation;image:BitmapFrame}
  | {type:'sceneError';token:number;message:string}
  | {type:'save';json:string}
  | {type:'ring'}
  | {type:'bell';at:number|null}
  | {type:'report'|'fatal';message:string}

export type SendMain=(message:ToMain,transfer?:Transferable[])=>void
