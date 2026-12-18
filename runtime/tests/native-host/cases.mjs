import { strict as assert } from 'node:assert'

const op=(op,id,rest)=>({op,id,...rest})
const shot=id=>op('shot',id), state=id=>op('state',id), click=id=>op('invoke',id)
const input=(id,value)=>op('input',id,{value}), key=value=>op('key',undefined,{value})
const advance=ms=>({op:'advance',ms}), resize=(width,height)=>({op:'resize',width,height})
const pointer=(id,x=15,y=15,kind='pointer')=>op(kind,id,{x,y})
const samples=[1,1.25,1.5,2].map(scale=>op('sample','main-board',{x:15,y:15,scale}))
const expected=(s,id,text)=>assert.equal(s.nodes[id]?.text,text,s.name+' '+id)
const orange=(s,id='main-board')=>s.nodes[id].scene.actions.find(n=>n.id===9)?.x

export const cases={
  materials:{
    steps:[
      shot('first'),
      op('sample','art',{x:255,y:175,scale:1}),op('sample','art',{x:200,y:165,scale:1}),
      click('sigma0'),shot('weak'),click('sigma2'),click('mode2'),shot('tint'),
      op('sample','art',{x:200,y:165,scale:1}),
      click('mode3'),shot('plain'),click('mode1'),op('settle'),shot('layer'),
      click('mode0'),click('light1'),shot('night'),click('lift'),op('settle'),
      op('hit','lift'),shot('raised'),click('right'),shot('shifted'),
      click('motion1'),click('lift'),op('settle'),op('hit','lift'),shot('lowered'),
      click('reset'),op('drag','sun',{dx:76,dy:0}),shot('dragged'),
      resize(404,841),shot('portrait'),op('reopen'),shot('reopened')
    ],
    verify(s,e) {
      const first=s.first.nodes, raised=s.raised.nodes, lower=s.lowered.nodes
      assert.equal(first.art.scene.shapes,1653)
      assert.equal(e.scenePackets[0].backdrops,1)
      assert.ok(e.scenePackets.every(p=>p.accepted))
      assert.equal(e.samples[0].color.toLowerCase(),'#ffffffff')
      assert.notEqual(e.samples[1].color,e.samples[2].color,'Blur did not change the sampled landscape')
      assert.equal(s.layer.nodes.glass.glassReady,true)
      assert.equal(s.layer.nodes.glass.backdrop.saturation,1.18)
      assert.equal(raised.tools.glassReady,true)
      assert.equal(raised.art.scene.revision,s.night.nodes.art.scene.revision)
      assert.equal(s.raised.layoutCalls,s.night.layoutCalls+1,'Only the target change needs layout')
      if(!s.raised.reducedMotion) assert.ok(s.raised.motionFrames>s.night.motionFrames)
      assert.ok(!s.raised.pendingMotion && !s.lowered.pendingMotion)
      for(const name of ['tools','left','right','lift']){
        assert.equal(first[name].y-raised[name].y,100)
        assert.equal(first[name].y,lower[name].y)
      }
      assert.ok(s.shifted.nodes.art.scene.revision>raised.art.scene.revision)
      assert.ok(e.dragTraces[0].start.capturedToken)
      assert.equal(s.reopened.slots,1)
      assert.equal(s.portrait.nodes.art.width,s.reopened.nodes.art.width)
      assert.ok(s.portrait.nodes.art.width<first.art.width)
      assert.ok(Object.values(s).every(f=>!f.problem))
    }
  },
  typography:{
    steps:[
      shot('first'),click('width1'),state('narrow'),click('align2'),shot('justify'),
      click('trim'),shot('ellipsis'),click('trim'),click('sample1'),state('punctuation'),
      click('sample2'),shot('emoji'),input('edit','一起写 Nuo 2026 👩‍💻'),state('edited'),
        input('edit','第一段\r\n\r\n第二段'),shot('multiline'),
        op('compose','edit',{value:'输入法确认'}),state('composed'),
      click('reset'),resize(406,883),shot('compact')
    ],
    verify(s,e) {
      assert.ok(e.measureRunsCalls>0 && e.graphemeCalls>0)
      assert.equal(e.textLayoutCalls,0,'Pretext paragraphs must not call PTX1')
      for(const frame of Object.values(s)){
        const {probe,passage,rule}=frame.nodes
        assert.deepEqual(probe.visibleLines.map(l=>l.text),['项目进度','75% · React','19.3.1'])
        assert.equal(probe.height,63)
        assert.equal(passage.height,passage.paragraph.lines.length*passage.paragraph.lineHeight)
        assert.ok(rule.y>=passage.y+passage.height)
        for(const p of [probe,passage]){
          assert.equal(p.paragraph.engine,'pretext')
          assert.deepEqual(p.visibleLines.map(l=>l.text),p.paragraph.lines.map(l=>l.text))
          for(const row of p.visibleLines) assert.ok(row.width+row.x<=p.width+1,'line overflows '+frame.name)
        }
      }
      assert.ok(s.narrow.nodes.passage.width<s.first.nodes.passage.width)
      assert.ok(s.justify.nodes.passage.visibleLines.some(l=>l.runs.length>1))
      assert.equal(s.ellipsis.nodes.passage.paragraph.truncated,true)
      assert.equal(s.ellipsis.nodes.passage.visibleLines.length,2)
      assert.match(s.ellipsis.nodes.passage.visibleLines[1].text,/…$/)
      assert.ok(s.emoji.nodes.passage.visibleLines.some(l=>l.text.includes('👨‍👩‍👧‍👦')))
      assert.equal(s.edited.nodes.passage.text,'一起写 Nuo 2026 👩‍💻')
        assert.equal(s.multiline.nodes.edit.textValue.replaceAll('\r\n','\n'),'第一段\n\n第二段')
        assert.deepEqual(s.multiline.nodes.passage.visibleLines.map(l=>l.text),['第一段','','第二段'])
        assert.equal(s.composed.nodes.passage.text,'输入法确认')
      assert.ok(s.compact.width<s.first.width)
    }
  },
  flowboard:{
    steps:[
      shot('first'),
      op('drag','card-a',{dx:62,dy:42,retained:true}),shot('moved'),
      op('drag','port-c-r',{to:'card-e'}),shot('connected'),
      click('undo'),state('undo'),click('reset'),state('reset'),
      op('drag','port-c-r',{dx:-1800,dy:-1200,cancel:true}),state('outside'),
      resize(940,710),shot('resized'),
      resize(408,809),shot('portrait'),op('drag','port-c-r',{to:'card-e'}),shot('portrait-connected'),
      op('drag','card-c',{dx:17,dy:35,retained:true,cancel:true}),state('portrait-cancelled'),
      resize(312,490),shot('minimum'),resize(1140,770),state('landscape')
    ],
    verify(s,e) {
      const prop=(k,name)=>s[k].nodes[name]
      const position=(k,id='card-a')=>[prop(k,id).x,prop(k,id).y]
      const edge=(k,id='edge-a-c')=>[...position(k,id),prop(k,id).d]
      const exists=(k,id='edge-c-e')=>Boolean(prop(k,id))
      const midpoint=(k,id)=>[prop(k,id).x+prop(k,id).width/2,prop(k,id).y+prop(k,id).height/2]
      const near=(p,[x,y])=>assert.ok(Math.hypot(p.x-x,p.y-y)<1.5,'layer DIP target was missed')
      const retained=e.dragTraces.filter(d=>d.id.startsWith('card-'))
      assert.equal(retained.length,2)
      for (const {id,token,start,moves,end} of retained) {
        const paths = id==='card-a'?['edge-a-c']:['edge-a-c','edge-b-c','edge-c-d','edge-c-e']
        assert.equal(moves.length,4)
        for(const [i,move] of moves.entries()) {
          assert.equal(move.dragMoves,start.dragMoves+i+1)
          assert.equal(move.hitToken,token)
          assert.deepEqual(Object.keys(move.paths).sort(),paths)
        }
        assert.deepEqual(end.paths,{})
      }
      assert.deepEqual(position('portrait-connected','card-c'),position('portrait-cancelled','card-c'))
      assert.deepEqual(edge('portrait-connected','edge-c-e'),edge('portrait-cancelled','edge-c-e'))
      for(const id of 'abcde') assert.equal(prop('first','card-'+id).kind,'drag')
      for(const id of ['edge-a-c','edge-b-c','edge-c-d']) {
        assert.equal(prop('first',id).kind,'path')
        assert.match(prop('first',id).d,/M.+[LC]/i)
      }
      assert.ok(!exists('first') && !exists('moved'))
      assert.notDeepEqual(position('moved'),position('first'))
      assert.notDeepEqual(edge('moved'),edge('first'),'incident connector did not follow its card')
      assert.equal(prop('connected','edge-c-e')?.kind,'path')
      assert.ok(!exists('undo'))
      assert.deepEqual(position('undo'),position('moved'))
      assert.deepEqual(position('reset'),position('first'))
      assert.deepEqual(edge('reset'),edge('first'))
      assert.ok(!exists('outside'))
      for (const frame of ['first','resized','portrait','portrait-connected','minimum','landscape']) {
        const canvas=prop(frame,'canvas')
        assert.ok(canvas.grid,frame+' must use the grid primitive')
        const cards=[...'abcde'].map(id=>prop(frame,'card-'+id))
        for (const [i,a] of cards.entries()) {
          assert.ok(a.width>0 && a.height>0 && a.x>=canvas.x && a.y>=canvas.y &&
            a.x+a.width<=canvas.x+canvas.width && a.y+a.height<=canvas.y+canvas.height,
            frame+' card out of bounds '+i)
          for (const [j,b] of cards.entries()) {
            if (i>=j) continue
            const xGap=Math.max(a.x,b.x)-Math.min(a.x+a.width,b.x+b.width)
            const yGap=Math.max(a.y,b.y)-Math.min(a.y+a.height,b.y+b.height)
            assert.ok(Math.max(xGap,yGap)>=8,frame+' cards overlap or lack separation '+i+' / '+j)
          }
        }
      }
      const [px,py]=midpoint('portrait','port-c-r')
      const [cx,cy]=midpoint('portrait','card-c')
      assert.ok(Math.abs(px-cx)<1 && py>cy,'outgoing port must face down in portrait')
      assert.ok(!exists('portrait') && exists('portrait-connected') && exists('minimum') && exists('landscape'))
      assert.notDeepEqual(edge('portrait-connected','edge-c-e'),edge('landscape','edge-c-e'))
      const events=e.events.filter(event=>event.kind==='drag')
      assert.equal(events.length,30)
      for(const [i,id] of ['card-a','port-c-r','port-c-r','port-c-r','card-c'].entries()) {
        const group=events.slice(i*6,i*6+6)
        const k=['first','moved','reset','portrait','portrait-connected'][i]
        assert.deepEqual(group.map(ev=>ev.phase),['down','move','move','move','move',i===2||i===4?'cancel':'up'])
        assert.ok(group.every(ev=>ev.token===prop(k,id).token),'lost drag identity during a React update')
        near(group[0],midpoint(k,id))
      }
      near(events[11],midpoint('moved','card-e'))
      near(events[23],midpoint('portrait','card-e'))
      assert.ok(events[17].x<0 && events[17].y<0,'lost signed off-window coordinates')
      near(events[17],[events[16].x,events[16].y])
    }
  },
  counter:{
    steps:[
      shot('first'),click('plus'),shot('increment'),click('minus'),click('minus'),state('negative'),
      click('clear'),resize(400,520),shot('narrow')
    ],
    verify(s,e) {
      expected(s.first,'count','0')
      expected(s.increment,'count','1')
      expected(s.negative,'count','-1')
      expected(s.narrow,'count','0')
      assert.ok(s.narrow.width<s.first.width && s.narrow.nodes.plus.x<s.first.nodes.plus.x)
      assert.ok(e.events.some(x=>x.kind==='resize'))
    }
  },
  whiteboard:{
    steps:[
      shot('first'),...samples,input('title','会议'),op('compose','title',{value:'会议草图'}),
      pointer('main-board',60,15,'down'),pointer('main-board',15,15,'up'),state('cross'),
      pointer('main-board'),shot('moved'),...samples,pointer('main-board'),state('back'),
      click('reset'),op('tab','reset'),shot('keyboard'),
      pointer('main-board',15,15,'down'),key('Space'),pointer('main-board',65,15,'up'),state('space'),
      click('main-board-9'),state('access'),click('toggle'),pointer('side-board'),shot('dual'),
      click('toggle'),state('single'),click('toggle'),state('restored'),
      click('reset'),click('toggle'),resize(768,590),pointer('main-board'),shot('resized'),
      op('failNext','side-board'),{...click('toggle'),allowError:true},
      {...state('rejected'),allowError:true},click('retry-view'),state('retried'),
      op('failNext','side-board'),{...pointer('side-board'),allowError:true},
      {...state('preserved'),allowError:true},click('retry-view'),state('repaired')
    ],
    verify(s,e) {
      const packets=e.scenePackets.filter(p=>p.testId==='main-board' && p.accepted)
      assert.ok(packets.some(p=>p.kind===1 && p.bytes===100))
      assert.ok(packets.some(p=>p.kind===6 && p.bytes===72 && p.puts===1 && p.raster==='dirty'))
      for(const p of e.scenePackets) if(p.accepted && (p.raster==='dirty'||p.raster==='reuse'))
        assert.equal(p.matchedFull,true,'retained Skia pixels differ from full draw')
      assert.equal(orange(s.first),10)
      assert.equal(orange(s.cross),10)
      assert.equal(orange(s.moved),60)
      assert.equal(orange(s.back),60)
      assert.equal(orange(s.space),60)
      assert.equal(orange(s.access),10)
      assert.equal(orange(s.dual,'side-board'),60)
      assert.equal(orange(s.dual),10)
      assert.equal(s.single.slots,1)
      assert.equal(s.restored.slots,2)
      assert.equal(orange(s.restored,'side-board'),60)
      assert.notEqual(s.restored.nodes['side-board'].scene.view,s.dual.nodes['side-board'].scene.view)
      assert.equal(s.resized.nodes.title.textValue,'会议草图')
      assert.equal(orange(s.resized),60)
      assert.ok(s.rejected.problem && s.rejected.nodes['side-board'].scene.revision===null)
      assert.equal(orange(s.retried,'side-board'),10)
      assert.equal(orange(s.preserved,'side-board'),10)
      assert.equal(orange(s.repaired,'side-board'),60)
      assert.equal(s.repaired.nodes.title.textValue,'会议草图')
      assert.ok(s.keyboard.nodes['main-board'].focused)
      for (const src of [1,2,3]) assert.ok(e.events.some(x=>x.kind==='press'&&x.source===src))
      assert.equal(e.events.filter(x=>x.kind==='input').length,2)
      assert.equal(e.samples.length,8)
      for (const [i,sample] of e.samples.entries()) {
        assert.equal(sample.color.toLowerCase(),i<4?'#ffffb564':'#ffa4dac4')
        assert.ok(sample.error<0.3,'inverse DPI mapping')
      }
    }
  },
  pomodoro:{
    steps:[
      shot('first'),input('task','完成今天的设计稿'),key('Enter'),click('settings'),shot('settings'),
      input('minutes-focus','121'),state('invalid'),
      input('minutes-focus','9'),click('cancel-settings'),state('cancelled'),
      click('settings'),key('Escape'),state('dismissed'),
      click('settings'),input('minutes-focus','1'),input('minutes-short','2'),input('minutes-long','3'),
      click('save-settings'),state('saved'),click('primary'),advance(12345),shot('running'),
      click('primary'),advance(30000),shot('paused'),click('primary'),advance(12000),
      {op:'reopen'},state('resume'),{op:'background',ms:36000},shot('finished'),
      advance(6000),state('still'),click('ack'),click('mute'),click('primary'),shot('break'),
      advance(120000),state('muted'),click('primary'),state('next'),click('reset'),
      click('long'),state('long'),click('skip'),state('skip'),
      ...[0,1,2].flatMap(i=>[click('primary'),advance(60000),click('ack'),...(i<2?[click('focus')]:[])]),
      state('fourth'),click('today'),shot('today'),click('close-dialog'),
      {op:'reopen'},resize(438,628),shot('compact')
    ],
    verify(s,e) {
      expected(s.first,'digits','25:00')
      assert.ok(s.first.nodes.mascot.scene.shapes>30)
      assert.equal(s.settings.modal,true)
      assert.equal(s.settings.nodes.primary.enabled,false)
      assert.equal(s.invalid.nodes['save-settings'].enabled,false)
      assert.equal(s.dismissed.modal,false)
      expected(s.cancelled,'digits','25:00')
      expected(s.saved,'digits','01:00')
      expected(s.running,'digits','00:48')
      expected(s.paused,'digits','00:48')
      expected(s.resume,'digits','00:36')
      expected(s.finished,'digits','00:00')
      assert.equal(s.finished.bellRequests,1)
      assert.equal(s.still.bellRequests,1)
      expected(s.break,'digits','02:00')
      assert.equal(s.muted.bellRequests,1)
      expected(s.next,'digits','01:00')
      expected(s.long,'digits','03:00')
      expected(s.skip,'digits','01:00')
      expected(s.fourth,'digits','03:00')
      expected(s.today,'total','4')
      expected(s.today,'total-minutes','累计专注 4 分钟')
      assert.equal(s.compact.nodes.task.textValue,'完成今天的设计稿')
      assert.equal(e.bellRequests,1)
      assert.ok(e.writes>0)
    }
  },
}
