import assert from 'node:assert/strict'

export async function flowboard({page,start,shot,id,press,touch}) {
  await start()
  const main = await page.context().newCDPSession(page)
  const pointer = async (phase,[x,y]) => {
    if(touch) {
      await main.send('Input.dispatchTouchEvent',{
        type:'touch'+phase, touchPoints:phase==='End'||phase==='Cancel'?[]:[{x,y,id:33}]
      })
    } else if (phase==='Start') {
      await page.mouse.move(x,y)
      await page.mouse.down()
    } else if (phase==='Move') await page.mouse.move(x,y,{steps:5})
    else if (phase==='Cancel') {
      await page.keyboard.press('Escape')
      await page.mouse.up()
    } else await page.mouse.up()
  }
  async function mid(name) {
    const box=await id(name).boundingBox()
    return [box.x+box.width/2,box.y+box.height/2]
  }
  const edge = (name='a-c')=>id('edge-'+name).locator('svg path').getAttribute('d')
  const numEdges = ()=>page.locator('[data-testid^="edge-"]').count()
  const near = (actual,expected)=>assert.ok(Math.hypot(actual[0]-expected[0],actual[1]-expected[1])<1.25,
    JSON.stringify({actual,expected}))
  const oncePainted=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
  const connect = async(from,to,finish='End')=>{
    const p=await mid(to)
    await pointer('Start',await mid(from))
    await pointer('Move',p)
    await pointer(finish,p)
    await oncePainted()
  }

  const boxes=await Promise.all([...('abcde')].map(k=>id('card-'+k).boundingBox()))
  for(const [i,a] of boxes.entries())for(const b of boxes.slice(i+1)) {
    assert.ok(a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y)
  }
  assert.equal(await numEdges(),3)
  await shot('first')
  const prior=await edge()
  const [x,y]=await mid('card-a')
  const target=[x+(touch?12:62),y+42]
  await pointer('Start',[x,y])
  await pointer('Move',target)
  await oncePainted()
  near(await mid('card-a'),target)
  assert.notEqual(await edge(),prior,'path did not follow while dragging')
  await pointer('End',target)
  near(await mid('card-a'),target)
  await shot('moved')

  const to=await mid('card-e')
  await pointer('Start',await mid('port-c-r'))
  await pointer('Move',to)
  await id('preview').waitFor()
  assert.match(await id('hint').textContent(),/测试反馈/)
  await shot('preview')
  await pointer('End',to)
  await id('edge-c-e').waitFor()
  assert.equal(await id('preview').count(),0)
  assert.equal(await numEdges(),4)
  await shot('connected')

  // Moving either end updates the attachment. One undo is one gesture.
  const previous=await edge('c-e')
  const away=[to[0]-15,to[1]-37]
  await pointer('Start',to)
  await pointer('Move',away)
  await pointer('End',away)
  await oncePainted()
  assert.notEqual(await edge('c-e'),previous)
  await press('undo')
  near(await mid('card-e'),to)
  assert.equal(await edge('c-e'),previous)
  await connect('port-c-r','card-e')
  await connect('port-e-l','card-c')
  await connect('port-b-l','card-b')
  await connect('port-d-l','card-e','Cancel')
  assert.equal(await numEdges(),4)
  await press('undo')
  assert.equal(await numEdges(),3)
  await connect('port-d-l','card-e')
  assert.equal(await numEdges(),4)
  await press('reset')
  near(await mid('card-a'),[x,y])
  assert.equal(await edge(),prior)
  assert.equal(await numEdges(),3)
  await pointer('Start',[x,y])
  await pointer('Move',target)
  await pointer('Cancel',target)
  await oncePainted()
  near(await mid('card-a'),[x,y])

  // A blank release cancels a connector, and a captured node cannot get lost outside.
  await pointer('Start',await mid('port-c-r'))
  await pointer('Move',[12,99])
  await pointer('End',[12,99])
  await oncePainted()
  assert.equal(await numEdges(),3)
  if(!touch) {
    await pointer('Start',[x,y])
    await pointer('Move',[-70,-70])
    await pointer('End',[-70,-70])
    await oncePainted()
    const a=await id('card-a').boundingBox()
    const board=await id('canvas').boundingBox()
    assert.ok(a.x>=0 && a.y>=board.y)
    await press('reset')
  }
  return {input:touch?'touch':'mouse',initial:3,connected:4,drag:true,cancel:true,undo:true,
    linkTracksCard:true,duplicateBlocked:true,reset:true}
}
