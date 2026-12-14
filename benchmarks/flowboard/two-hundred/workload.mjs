export function business(split){
  const {React:R,components:{Window,Stack,Button,Text}}=globalThis.Nuo
  const h=R.createElement
  const now=()=>performance.timeOrigin+performance.now()
  const trace={first:0,last:0,count:0,attempts:0}
  function calculate(){
    trace.first ||= now()
    const end=performance.now()+1
    while(performance.now()<end){} // model 1 ms of CPU work per card
    trace.last=now()
    trace.count++
  }
  function Card({index,revision}){
    if(revision && split)calculate()
    return h(Stack,{absolute:true,left:16+index%20*40,top:90+Math.floor(index/20)*36,
      width:34,height:30,radius:5,background:revision?'#257960':'#c1d6cf',testId:'tile-'+index})
  }
  const Board=R.memo(function Board({revision}){
    if(revision)trace.attempts++
    return Array.from({length:200},(_,index)=>{
      if(revision && !split)calculate()
      return h(Card,{key:index,index,revision})
    })
  })
  function Status({selected,revision}){
    return h(Stack,{height:52},
      h(Text,{testId:'status',height:22,width:300},revision+'/'+selected),
      h(Text,{testId:'trace',height:22,width:800},JSON.stringify(trace)))
  }
  function App(){
    const [revision,update]=R.useState(0)
    const [selected,select]=R.useState(0)
    return h(Window,{title:'Nuo · 卡片批量计算'},
      h(Button,{testId:'batch',height:40,onPress:()=>R.startTransition(()=>update(1))},'重算 200 张卡片'),
      h(Button,{testId:'pick',height:40,onPress:()=>select(1)},'立即选中'),
      h(Board,{revision}),
      h(Stack,{height:380}),h(Status,{revision,selected}))
  }
  globalThis.Nuo.start(App,{id:'compute200',api:1,title:'200 cards',width:840,height:540})
}
