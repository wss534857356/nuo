declare module '*.nuo.css' {
  const classes: Readonly<Record<string, import('@nuo/components').NuoStyle>>
  export default classes
}
