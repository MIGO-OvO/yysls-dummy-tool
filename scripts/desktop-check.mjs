import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const presets = JSON.parse(await readFile('templates/presets.json','utf8'))
const recording = JSON.parse(await readFile('examples/recording-sample.json','utf8'))
const png = await readFile('examples/ocr-settlement.png')
const screenshot = { url: 'data:image/png;base64,'+png.toString('base64'), width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
const port = 41873
const output = process.env.YYSLSTEST_SCREENSHOTS || '.work/screenshots'
await mkdir(output,{ recursive:true })
const server = spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{
  windowsHide:true,stdio:['ignore','ignore','pipe'],
})
server.stderr.on('data',data=>process.stderr.write(data))
let browser
try {
  for (let attempt=0; attempt<50; attempt++) {
    try { if ((await fetch('http://127.0.0.1:' + port)).ok) break } catch {}
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  browser = await chromium.launch({ channel:'msedge',headless:true })
  const page = await browser.newPage({viewport:{width:1440,height:860}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(({ presets,recording,screenshot })=>{
    const read=(name,fallback)=>JSON.parse(sessionStorage.getItem('qa-'+name) ?? JSON.stringify(fallback))
    const mock={
      presets, projects:read('projects',[]), tasks:read('tasks',[]), runs:read('runs',[]), images:read('images',[]), workspace:read('workspace',{}),
      controls:read('controls',{record:8,stop:9,test_start:10,test_stop:11}),warning:'',active:null,armed_weapon:null,armed_test:null,
      recordings:[{ id:recording.id,name:recording.name,build:recording.project.build.name,created_at:recording.created_at,
        duration_us:recording.duration_us,reason:recording.reason,truncated:recording.truncated,count:recording.raw.length,motion:true }],
    }
    const persist=name=>sessionStorage.setItem('qa-'+name,JSON.stringify(mock[name]))
    const cloned=value=>structuredClone(value)
    const listeners=new Map()
    const callbacks=new Map()
    let uid=0
    let maximized=false
    const imageRead=region=>({text:'Total Damage 1234567\nDPS 10288',engine_language:'zh-Hans',region,damage:1234567,dps:10288,duration_us:5200000})
    const whole={x:0,y:0,width:screenshot.width,height:screenshot.height,dpi:96,language:'',scale:2}
    const addShot=(source,run_id)=>{
      const index=mock.images.length+1
      const info={id:'shot-'+index,width:screenshot.width,height:screenshot.height,dpi:96,
        created_at:new Date(Date.UTC(2026,10,27,0,0,index)).toISOString(),source,run_id}
      mock.images.unshift({info,bytes:23012,reading:{ocr:imageRead(whole),error:null}})
      persist('images')
      return info
    }
    const emit=(name,payload)=>{
      for (const callback of listeners.get(name)??[]) callbacks.get(callback)?.({event:name,id:callback,payload})
    }
    window.__wbqa=mock
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:'main'}},
      transformCallback(fn){ callbacks.set(++uid,fn);return uid },
      async invoke(cmd,args={}){
        if (cmd==='plugin:app|version')return '0.1.6'
        if (cmd==='check_update'){
          mock.updateChecks=(mock.updateChecks??0)+1
          const mode=mock.updateMode??'current'
          if (mode==='error') throw Error('无法连接 GitHub，请检查网络后重试')
          return mode==='newer' ? '0.1.10' : null
        }
        if (cmd==='install_update'){mock.installVersion=args.version;return null}
        if (cmd==='plugin:window|is_maximized')return maximized
        if (cmd==='plugin:window|toggle_maximize'){maximized=!maximized;return null}
        if (cmd==='plugin:window|minimize'){mock.lastWindowCommand=cmd;return null}
        if (cmd==='plugin:window|close'){
          mock.lastWindowCommand=cmd
          emit('tauri://close-requested',null)
          return null
        }
        if (cmd==='finish_close'){mock.closed=(mock.closed??0)+1;return null}
        if (cmd==='plugin:dialog|open')return 'fixture.png'
        if (cmd==='import_image')return addShot('fixture.png')
        if (cmd==='load_image')return {info:mock.images.find(item=>item.info.id===args.id).info,url:screenshot.url}
        if (cmd==='recognize_image'){
          mock.lastArea=cloned(args.region)
          const ocr=imageRead(args.region??whole)
          mock.images.find(item=>item.info.id===args.id).reading={ocr,error:null}
          persist('images')
          return ocr
        }
        if (cmd==='capture_image'){
          mock.lastCapture=cloned(args)
          mock.active='image'
          const image=addShot(args.target.title)
          setTimeout(()=>{mock.active=null;emit('operation',{kind:'image',id:image.id})},150)
          return null
        }
        if (cmd==='plugin:event|listen'){
          listeners.set(args.event,[...(listeners.get(args.event)??[]),args.handler])
          return args.handler
        }
        if (cmd==='plugin:event|unlisten')return null
        if (cmd==='bootstrap')return cloned(mock)
        if (cmd==='list_windows')return [{hwnd:100,pid:201,title:'燕云十六声 - Microsoft Edge'},
          {hwnd:read('new-window',false)?103:101,pid:202,title:'本地接收器 · 界面测试'}, {hwnd:102,pid:203,title:'燕云十六声'}]
        if (cmd==='validate_project')return { count:4,duration_us:4_000_000 }
        if (cmd==='prepare_axis')return cloned(args.project)
        if (cmd==='save_project'){
          mock.projects=[cloned(args.project),...mock.projects.filter(p=>p.id!==args.project.id)]
          persist('projects')
          return cloned(args.project)
        }
        if (cmd==='save_workspace'){
          mock.workspace[args.key]=cloned(args.value)
          persist('workspace')
          return null
        }
        if (cmd==='set_controls'){
          const keys=Object.values(args.controls)
          if (new Set(keys).size!==keys.length) throw Error('四个快捷键须使用不同的键')
          mock.controls=cloned(args.controls)
          persist('controls')
          return ''
        }
        if (cmd==='arm_record' || cmd==='start_record'){
          mock.lastRecordRequest=cloned(args.request)
          mock.armed_weapon=args.request.project.build.weapons[args.request.project.rotation.starting_weapon]
          return null
        }
        if (cmd==='recording_detail'){
          const trace=recording.raw.map((_,i)=>({before:i>6 ? 1:0,after:i>=6 ? 1:0,switches:i===6 ? 1:0}))
          return { recording:cloned(recording),trace }
        }
        if (cmd==='convert_recording'){
          const draft=cloned(recording.project)
          draft.id='converted-sample'
          draft.name='录制副本 · 界面测试'
          const nodes=draft.rotation.nodes
          const end=nodes.at(-1)
          end.start_us=args.toUs-args.fromUs
          nodes.at(-2).next='recorded-wheel'
          nodes.splice(-1,0,{id:'recorded-wheel',kind:'combo',label:'滚轮切换 → 十方破阵',start_us:end.start_us,duration_us:0,
            next:end.id,action:'switch_scroll',recorded_chord:['WheelDown'],atoms:[{at_us:0,order:17,op:'wheel',code:'WheelDown',value:-120}]})
          return draft
        }
        if (cmd==='save_task'){mock.tasks.unshift(cloned(args.task));persist('tasks');return cloned(args.task)}
        if (cmd==='arm_play'){
          mock.armed_test={project:args.request.variant.project.name,target:args.request.target.title}
          mock.armedPlayRequest=cloned(args.request)
          return null
        }
        if (cmd==='disarm_play'){mock.armed_test=null;return null}
        if (cmd==='start_play'){
          mock.armed_test=null
          mock.lastPlayRequest=cloned(args.request)
          const task=mock.tasks.find(t=>t.id===args.request.task_id)
          const detail={ id:'test-run',task_id:task?.id??null,round:0,group:'A',created_at:'2026-11-27T00:00:00Z',
            target:args.request.target,snapshot:args.request.variant,protocol:args.request.protocol,
            plan:{events:[],duration_us:args.request.protocol.duration_us},
            report:{reason:'完成',elapsed_us:4_000_000,events:[],cleanup:[],metrics:{p50_us:24,p95_us:83,max_us:121,drift_us:12}},
            settlement:null }
          mock.runs=[{task_id:detail.task_id,round:detail.round}]
          persist('runs')
          const image=addShot(args.request.target.title,detail.id)
          setTimeout(()=>emit('operation',{kind:'play',id:detail.id,image_id:image.id}),150)
          return null
        }
        throw Error('未实现的界面测试 IPC '+cmd)
      },
    }
  },{presets,recording,screenshot})
  await page.goto('http://127.0.0.1:' + port)
  await page.locator('.axis-editor').waitFor()
  assert.equal(await page.getByRole('heading',{name:'排轴工作台'}).count(),0)
  assert.equal(await page.getByText('排轴 · 录制 · 打桩',{exact:true}).count(),0)
  assert.equal(await page.locator('[data-tauri-drag-region]').count(),1)
  const checkTopControls=async()=>{
    const editor=await page.locator('.editor').boundingBox()
    for(const label of ['倒计时录制','执行一轮']) {
      const control=await page.getByRole('button',{name:label,exact:true}).boundingBox()
      assert.ok(control && editor && control.y+control.height<=editor.y)
    }
    assert.ok(await page.locator('.axis-editor').evaluate(el=>el.clientWidth>=document.querySelector('.projectbar').clientWidth-2))
  }
  await checkTopControls()
  await page.getByRole('button',{name:'最大化',exact:true}).click()
  await page.getByRole('button',{name:'还原窗口',exact:true}).click()
  await page.getByRole('button',{name:'最小化',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.lastWindowCommand==='plugin:window|minimize')
  await page.getByRole('button',{name:'关闭窗口',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.lastWindowCommand==='plugin:window|close')
  await page.waitForFunction(()=>window.__wbqa.closed===1)
  await page.mouse.move(18,160)
  await page.locator('.react-flow__node').first().waitFor()
  await page.getByLabel('按住时长',{exact:true}).waitFor()
  assert.equal(await page.getByLabel('按住时长',{exact:true}).inputValue(),'0.95')
  await page.screenshot({path:output+'/editor.png'})
  await page.setViewportSize({width:1040,height:680})
  await page.getByRole('button',{name:'关闭窗口',exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
  await checkTopControls()
  await page.screenshot({path:output+'/workspace-1040.png'})
  const updateButton=page.getByRole('button',{name:'软件更新',exact:true})
  const updateDialog=page.getByRole('dialog',{name:'软件更新'})
  const checkUpdate=updateDialog.getByRole('button',{name:'检查更新'})
  await page.waitForFunction(()=>window.__wbqa.updateChecks>=1)
  await updateButton.click()
  await updateDialog.getByText('当前版本 v0.1.6').waitFor()
  assert.equal(await updateDialog.getByLabel('GitHub 只读令牌').count(),0)
  await updateDialog.getByText('已是最新版本').waitFor()
  await page.evaluate(()=>{window.__wbqa.updateMode='error'})
  await checkUpdate.click()
  await updateDialog.getByRole('alert').getByText('无法连接 GitHub，请检查网络后重试').waitFor()
  await page.evaluate(()=>{window.__wbqa.updateMode='newer'})
  await checkUpdate.click()
  await updateDialog.getByText('发现 v0.1.10。安装后将重新打开程序。').waitFor()
  await page.locator('.window-update.has-update .update-dot').waitFor()
  await page.screenshot({path:output+'/update-1040.png'})
  await updateDialog.getByRole('button',{name:'下载并安装'}).click()
  await page.waitForFunction(()=>window.__wbqa.installVersion==='0.1.10')
  await updateDialog.getByRole('button',{name:'关闭',exact:true}).click()
  await page.evaluate(()=>{window.__wbqa.updateMode='current'})
  await updateButton.click()
  await updateDialog.getByText('已是最新版本').waitFor()
  await page.keyboard.press('Escape')
  await updateDialog.waitFor({state:'hidden'})
  await page.setViewportSize({width:1440,height:860})
  const setNum=async(label,value)=>{
    const field=page.getByLabel(label,{exact:true})
    await field.fill(value);await field.press('Enter')
  }
  await setNum('按住时长','0.951')
  await page.getByLabel('按住时长',{exact:true}).press('ArrowUp')
  assert.equal(await page.getByLabel('按住时长',{exact:true}).inputValue(),'0.952')
  await page.waitForFunction(()=>window.__wbqa.projects[0]?.rotation.nodes.find(n=>n.id==='charge')?.duration_us===952_000)
  await setNum('动画占用','0.001')
  await page.waitForFunction(()=>window.__wbqa.projects[0]?.rotation.nodes.find(n=>n.id==='charge')?.animation_us===1000)
  assert.equal(await page.getByLabel('按住时长',{exact:true}).getAttribute('step'),'0.001')
  await page.waitForFunction(()=>window.__wbqa.workspace['test:'+window.__wbqa.projects[0].id]?.protocol.duration_us===window.__wbqa.projects[0].rotation.nodes.at(-1).start_us)
  const before=await page.evaluate(()=>JSON.stringify(window.__wbqa.projects[0].rotation.nodes))
  assert.equal(await page.getByRole('navigation').getByRole('button').count(),3)
  assert.ok(await page.getByRole('button',{name:'倒计时录制',exact:true}).isVisible())
  assert.ok(await page.getByRole('button',{name:'执行一轮',exact:true}).isVisible())
  const fixedNode=page.locator('.react-flow__node[data-id="charge"]')
  const position=await fixedNode.getAttribute('style')
  await fixedNode.scrollIntoViewIfNeeded()
  const bounds=await fixedNode.boundingBox()
  await page.mouse.move(bounds.x+40,bounds.y+25)
  await page.mouse.down()
  await page.mouse.move(bounds.x+90,bounds.y+65,{steps:8})
  await page.mouse.up()
  assert.equal(await fixedNode.getAttribute('style'),position)
  const viewport=await page.locator('.react-flow__viewport').getAttribute('style')
  await page.mouse.wheel(0,120)
  assert.equal(await page.locator('.react-flow__viewport').getAttribute('style'),viewport)
  await page.getByRole('button',{name:'保存方案',exact:true}).click()
  await page.getByText('方案已保存',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__wbqa.projects[0].rotation.nodes)),before)
  const node = id => page.locator(`.react-flow__node[data-id="${id}"]`)
  const edge = id => page.locator(`.react-flow__edge[data-id="${id}"]`)
  await page.locator('.flow-area').evaluate(el=>el.scrollTop=0)
  await node('fly').click()
  await node('slash').click({ modifiers:['Control'] })
  await page.getByRole('heading',{name:'批量设置 · 2 个节点'}).waitFor()
  await page.getByLabel('批量按住 / 等待时长',{exact:true}).fill('0.125')
  await page.getByLabel('批量动作间隔',{exact:true}).fill('0.6')
  await page.getByRole('button',{name:'应用到所选节点'}).click()
  await page.waitForFunction(()=>window.__wbqa.projects[0].rotation.nodes.find(n=>n.id==='fly').duration_us===125_000)
  const timings = await page.evaluate(()=>window.__wbqa.projects[0].rotation.nodes.slice(1,3).map(n=>[n.start_us,n.duration_us]))
  assert.deepEqual(timings,[[240_000,125_000],[965_000,125_000]])
  await node('fly').scrollIntoViewIfNeeded()
  const middle = await edge('fly/slash').locator('.react-flow__edge-interaction').evaluate(path=>{
    const point = path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM())
    return { x:point.x,y:point.y }
  })
  await page.mouse.click(middle.x,middle.y)
  await page.getByRole('button',{name:'删除所选连线'}).waitFor()
  assert.ok(await page.getByRole('button',{name:'删除所选连线'}).isEnabled())
  await page.keyboard.press('Delete')
  await page.getByText('1 处待连接',{exact:true}).waitFor()
  assert.equal(await edge('fly/slash').count(),0)
  const dragBetween = async (from,to) => {
    await from.scrollIntoViewIfNeeded()
    await to.scrollIntoViewIfNeeded()
    const a=await from.boundingBox()
    const b=await to.boundingBox()
    assert.ok(a && b)
    await page.mouse.move(a.x+a.width/2,a.y+a.height/2)
    await page.mouse.down()
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:12})
    await page.mouse.up()
  }
  await dragBetween(node('fly').locator('.react-flow__handle.source'),node('slash').locator('.react-flow__handle.target'))
  await edge('fly/slash').waitFor()
  await dragBetween(edge('fly/slash').locator('.react-flow__edgeupdater-target'),node('breath').locator('.react-flow__handle.target'))
  await edge('fly/breath').waitFor()
  await page.getByRole('button',{name:'撤销',exact:true}).click()
  await edge('fly/slash').waitFor()
  await node('repeat').click()
  await setNum('循环间隔','0.001')
  await page.waitForFunction(()=>window.__wbqa.projects[0].rotation.nodes.find(n=>n.id==='repeat').gap_us===1000)
  await page.getByRole('button',{name:'撤销',exact:true}).click()
  await node('fly').click()
  await page.getByRole('button',{name:'后移节点',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.projects[0].rotation.nodes[2].id==='fly')
  await page.getByRole('button',{name:'撤销',exact:true}).click()
  await page.getByRole('button',{name:'组合输入',exact:true}).click()
  const atoms=page.getByRole('textbox',{name:'原子事件',exact:true})
  assert.match(await atoms.inputValue(),/0\.06 2 up/)
  await atoms.fill('0 0 down K69\n0.001 1 up K69')
  await page.getByRole('button',{name:'应用原子事件',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.projects[0].rotation.nodes.some(n=>n.kind==='combo' && n.duration_us===1000 && n.atoms[1].at_us===1000))
  await page.getByRole('button',{name:'撤销',exact:true}).click()
  await page.getByRole('button',{name:'撤销',exact:true}).click()
  const nav=page.getByRole('navigation')
  await nav.getByRole('button',{name:'键位与流派'}).click()
  await page.getByRole('button',{name:'惯用侧键',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'惯用侧键',exact:true}).getAttribute('aria-pressed'),'true')
  assert.equal(await page.getByRole('textbox',{name:'卸势',exact:true}).inputValue(),'RMB')
  assert.equal(await page.getByRole('textbox',{name:'重击',exact:true}).inputValue(),'Mouse5')
  assert.equal(await page.getByRole('textbox',{name:'滚轮切换武器',exact:true}).inputValue(),'WheelDown')
  await page.getByLabel('键位方案名称',{exact:true}).fill('侧键 · 我的设置')
  await page.getByLabel('游戏客户端版本',{exact:true}).fill('回归版本')
  await page.getByLabel('起始武器',{exact:true}).selectOption('1')
  await page.getByRole('textbox',{name:'重击',exact:true}).fill('G')
  await page.getByRole('textbox',{name:'重击',exact:true}).press('Enter')
  await page.getByRole('button',{name:'惯用键鼠',exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('input[aria-label="重击"]')?.value==='R')
  assert.equal(await page.getByRole('textbox',{name:'重击',exact:true}).inputValue(),'R')
  assert.equal(await page.getByRole('textbox',{name:'特殊技',exact:true}).inputValue(),'~')
  await page.getByRole('button',{name:'惯用侧键',exact:true}).click()
  assert.equal(await page.getByRole('textbox',{name:'重击',exact:true}).inputValue(),'G')
  assert.equal(await page.getByLabel('键位方案名称',{exact:true}).inputValue(),'侧键 · 我的设置')
  const flows=page.getByLabel('选择流派模板',{exact:true})
  await flows.selectOption(presets[1].build.id)
  assert.equal(await page.getByRole('textbox',{name:'重击',exact:true}).inputValue(),'R')
  await flows.selectOption(presets[0].build.id)
  assert.equal(await page.getByRole('textbox',{name:'重击',exact:true}).inputValue(),'G')
  assert.equal(await page.getByLabel('起始武器',{exact:true}).inputValue(),'1')
  await setNum('停止打桩 F 键','10')
  await page.getByText(/快捷键待应用/).waitFor()
  await page.waitForFunction(()=>window.__wbqa.workspace.controls?.test_stop===10)
  assert.equal(await page.evaluate(()=>window.__wbqa.controls.test_stop),11)
  await page.reload()
  await page.getByRole('heading',{name:'键位与流派',exact:true}).waitFor()
  assert.equal(await page.getByRole('textbox',{name:'重击',exact:true}).inputValue(),'G')
  assert.equal(await page.getByLabel('游戏客户端版本',{exact:true}).inputValue(),'回归版本')
  assert.equal(await page.getByLabel('停止打桩 F 键',{exact:true}).inputValue(),'10')
  await page.getByLabel('停止打桩 F 键',{exact:true}).fill('7')
  await page.getByRole('button',{name:'关闭窗口',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.closed===1 && window.__wbqa.workspace.controls.test_stop===7)
  await page.waitForFunction(()=>window.__wbqa.controls.test_stop===7)
  await page.mouse.move(18,160)
  await page.getByText('已自动保存',{exact:true}).waitFor()
  await page.screenshot({path:output+'/autosave.png'})
  await nav.getByRole('button',{name:'排轴与打桩'}).click()
  const recordingPage=page.locator('.records')
  await page.waitForFunction(()=>document.querySelector('select[aria-label="目标窗口"]')?.value==='102')
  await page.getByLabel('目标窗口',{exact:true}).selectOption('101')
  await recordingPage.getByLabel('本次起手武学',{exact:true}).selectOption('1')
  await recordingPage.getByLabel('同时录制鼠标视角',{exact:true}).check()
  await setNum('倒计时','2.5')
  await recordingPage.getByRole('button',{name:/准备 F8/}).click()
  await page.getByText('热键已准备 · 十方破阵 起手',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>{
    const {project,motion,delay_ms}=window.__wbqa.lastRecordRequest
    return [project.rotation.starting_weapon,project.keymap.bindings.move_forward,motion,delay_ms]
  }),[1,['K87'],true,2500])
  await recordingPage.getByRole('button',{name:'倒计时录制',exact:true}).click()
  assert.equal(await page.evaluate(()=>window.__wbqa.lastRecordRequest.project.rotation.starting_weapon),1)
  await page.locator('.record-details > summary').click()
  await page.getByRole('button',{name:/蓄力与快速连点样例/}).click()
  await page.getByText('系统重复',{exact:true}).waitFor()
  await page.getByRole('cell',{name:'换武 ×1',exact:true}).waitFor()
  await setNum('裁剪起点','0.15')
  await nav.getByRole('button',{name:'键位与流派'}).click()
  await nav.getByRole('button',{name:'排轴与打桩'}).click()
  await page.locator('.record-details > summary').click()
  await page.getByLabel('裁剪起点',{exact:true}).waitFor()
  assert.equal(await page.getByLabel('裁剪起点',{exact:true}).inputValue(),'0.15')
  await setNum('裁剪起点','0')
  await page.screenshot({path:output+'/recording.png'})
  await page.getByRole('button',{name:'生成可编辑轴'}).click()
  await page.locator('.axis-editor').waitFor()
  await page.waitForFunction(()=>window.__wbqa.projects.some(p=>p.id==='converted-sample'))
  const axis=page.getByLabel('打开方案',{exact:true})
  await node('recorded-wheel').locator('[title="WheelDown"]').waitFor()
  await axis.selectOption(presets[0].id)
  await nav.getByRole('button',{name:'键位与流派'}).click()
  const scrollBinding=page.getByRole('textbox',{name:'滚轮切换武器',exact:true})
  await scrollBinding.fill('WheelLeft')
  await scrollBinding.press('Enter')
  await axis.selectOption('converted-sample')
  await nav.getByRole('button',{name:'排轴与打桩'}).click()
  await node('recorded-wheel').locator('[title="WheelLeft"]').waitFor()
  await node('recorded-wheel').click()
  assert.match(await page.getByRole('textbox',{name:'录制原子事件'}).inputValue(), /WheelDown -120/)
  await page.waitForFunction(key=>window.__wbqa.workspace[key]?.keymap.bindings.switch_scroll[0]==='WheelLeft',`keymap:${presets[0].build.id}`)
  await page.reload()
  await node('recorded-wheel').locator('[title="WheelLeft"]').waitFor()
  await nav.getByRole('button',{name:'排轴与打桩'}).click()
  await page.getByLabel('目标窗口',{exact:true}).selectOption('101')
  await page.locator('.test-details > summary').click()
  await page.getByRole('button',{name:'A/B 交替'}).click()
  await page.getByLabel('任务名称',{exact:true}).fill('装备对比草稿')
  await page.getByText('测试条件',{exact:true}).click()
  await page.getByLabel('木桩条件',{exact:true}).fill('训练木桩 · 自订条件')
  const gearA=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'A 组装备',exact:true})})
  const affixes=gearA.getByLabel('装备与词条',{exact:true})
  await affixes.fill('会心 +12')
  assert.equal(await affixes.inputValue(),'会心 +12')
  await setNum('每组轮数','7')
  await setNum('执行倒计时','4.5')
  await setNum('结算截图延时','1.8')
  await page.waitForFunction(()=>window.__wbqa.workspace['test:converted-sample']?.a.stats==='会心 +12')
  await axis.selectOption(presets[0].id)
  await page.locator('.test-details > summary').click()
  assert.ok(await page.getByRole('button',{name:'单轮',exact:true}).evaluate(button=>button.classList.contains('on')))
  await axis.selectOption('converted-sample')
  await page.locator('.test-details > summary').click()
  await page.getByText('测试条件',{exact:true}).click()
  assert.equal(await page.getByLabel('任务名称',{exact:true}).inputValue(),'装备对比草稿')
  assert.equal(await page.getByLabel('木桩条件',{exact:true}).inputValue(),'训练木桩 · 自订条件')
  assert.equal(await page.getByLabel('执行倒计时',{exact:true}).inputValue(),'4.5')
  assert.equal(await affixes.inputValue(),'会心 +12')
  await page.getByRole('button',{name:'保存任务快照'}).click()
  await page.getByText('下一轮 A · 装备 A · 裂石·钧').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.__wbqa.tasks[0].a.project.keymap.bindings.switch_scroll),['WheelLeft'])
  await page.getByLabel('装备与准备状态已就绪').check()
  await page.getByRole('button',{name:'准备 F10 启动',exact:true}).click()
  await page.getByText(/已准备 · 本地接收器/).waitFor()
  assert.ok(await page.evaluate(()=>window.__wbqa.armedPlayRequest.task_id))
  const disarm = page.getByRole('button',{name:'取消准备',exact:true})
  await disarm.scrollIntoViewIfNeeded()
  await page.screenshot({path:output+'/test.png'})
  await disarm.click()
  await disarm.waitFor({state:'detached'})
  await page.getByLabel('装备与准备状态已就绪').check()
  await page.getByRole('button',{name:'开始下一轮'}).click()
  await page.getByRole('heading',{name:'截图与伤害',exact:true}).waitFor()
  await page.locator('.shot-values').getByText('1,234,567',{exact:true}).waitFor()
  await page.locator('.shot-values').getByText('10,288',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.__wbqa.lastPlayRequest.capture_delay_ms),1800)
  assert.equal(await page.evaluate(()=>window.__wbqa.images[0].info.run_id),'test-run')
  await setNum('截图倒计时','1.5')
  await page.getByRole('button',{name:'截取窗口',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.workspace.screenshot==='shot-2' && window.__wbqa.lastCapture.delayMs===1500)
  await page.getByRole('button',{name:'导入图片',exact:true}).click()
  await page.getByRole('heading',{name:'fixture.png',exact:true}).waitFor()
  const history = page.locator('.shot-list').getByRole('button')
  assert.equal(await history.count(),3)
  await history.last().click()
  await page.waitForFunction(()=>window.__wbqa.workspace.screenshot==='shot-1')
  const preview=page.locator('.shot-preview .screenshot')
  await preview.getByRole('img',{name:'结算截图原图'}).evaluate(img=>img.decode())
  await page.getByRole('button',{name:'框选识别',exact:true}).click()
  await page.locator('.shot-crop-guide').waitFor()
  await preview.scrollIntoViewIfNeeded()
  const imageBounds=await preview.boundingBox()
  assert.ok(imageBounds)
  const {x,y,width,height}=imageBounds
  await page.mouse.move(x+width*0.07,y+height*0.12)
  await page.mouse.down()
  await page.mouse.move(x+width*0.8,y+height*0.7,{steps:10})
  await page.mouse.up()
  await page.waitForFunction(()=>window.__wbqa.lastArea?.width>0 &&
    window.__wbqa.workspace.screenshot==='shot-1' && window.__wbqa.workspace['screenshot-area:shot-1']?.width>0)
  assert.ok((await page.evaluate(()=>window.__wbqa.lastArea.width))<screenshot.width)
  await page.evaluate(()=>sessionStorage.setItem('qa-new-window','true'))
  await page.reload()
  await page.getByRole('heading',{name:'截图与伤害',exact:true}).waitFor()
  assert.equal(await page.getByLabel('打开方案').inputValue(),'converted-sample')
  await preview.locator('.region').waitFor()
  await page.locator('.shot-values').getByText('10,288',{exact:true}).waitFor()
  assert.equal(await history.count(),3)
  assert.equal(await page.getByLabel('截图倒计时',{exact:true}).inputValue(),'1.5')
  await page.screenshot({path:output+'/screenshots.png'})
  await nav.getByRole('button',{name:'排轴与打桩'}).click()
  assert.equal(await page.getByLabel('目标窗口',{exact:true}).inputValue(),'103')
  await page.locator('.test-details > summary').click()
  assert.equal(await page.getByLabel('每组轮数',{exact:true}).inputValue(),'7')
  assert.equal(await page.getByLabel('任务名称',{exact:true}).inputValue(),'装备对比草稿')
  await axis.selectOption(presets[0].id)
  await nav.getByRole('button',{name:'排轴与打桩'}).click()
  assert.equal(await recordingPage.getByLabel('本次起手武学',{exact:true}).inputValue(),'1')
  assert.equal(await recordingPage.getByLabel('倒计时',{exact:true}).inputValue(),'2.5')
  assert.equal(await recordingPage.getByLabel('同时录制鼠标视角',{exact:true}).isChecked(),true)
  await page.getByRole('button',{name:'保存方案',exact:true}).click()
  for (const legacyPage of ['record','test']) {
    await page.evaluate(legacy=>{
      const workspace=JSON.parse(sessionStorage.getItem('qa-workspace'))
      workspace.page=legacy
      sessionStorage.setItem('qa-workspace',JSON.stringify(workspace))
    },legacyPage)
    await page.reload()
    await page.locator('.axis-editor').waitFor()
    assert.ok(await page.getByRole('button',{name:'倒计时录制',exact:true}).isVisible())
    assert.ok(await page.getByRole('button',{name:'执行一轮',exact:true}).isVisible())
  }
  await page.evaluate(()=>{
    const projects=JSON.parse(sessionStorage.getItem('qa-projects'))
    const workspace=JSON.parse(sessionStorage.getItem('qa-workspace'))
    const project=projects.find(p=>p.id===workspace.project)
    const nodes=project.rotation.nodes
    const end=nodes.pop()
    const start=end.start_us
    for(let i=0;i<40;i++) nodes.push({id:'long-'+i,kind:'wait',label:'等待 '+i,start_us:start+i*1000,duration_us:1000})
    end.start_us=start+40000
    nodes.push(end)
    nodes.forEach((node,i)=>node.next=nodes[i+1]?.id??null)
    sessionStorage.setItem('qa-projects',JSON.stringify(projects))
  })
  await page.reload()
  await node('long-39').waitFor()
  await node('long-39').scrollIntoViewIfNeeded()
  await node('long-39').click()
  assert.equal(await page.getByLabel('等待时长',{exact:true}).inputValue(),'0.001')
  assert.ok(await page.locator('.flow-area').evaluate(el=>el.scrollTop>0 && el.scrollWidth<=el.clientWidth))
  await page.screenshot({path:output+'/workspace-long-axis.png'})
  assert.deepEqual(errors,[])
  console.log('Headless Edge UI passed: unified workspace, fixed layout and long-axis scrolling, 0.001-second input, legacy page restoration, preset and axis switching, autosave, recording, test arming, auto capture and OCR.')
} finally {
  await browser?.close()
  server.kill()
}
