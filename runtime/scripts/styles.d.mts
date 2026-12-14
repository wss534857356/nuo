import type {Plugin} from 'esbuild'
import type {NuoStyle} from '@nuo/components'
export declare function compileStyles(source:string,file?:string):Record<string, NuoStyle>
export declare const stylesPlugin:Plugin
