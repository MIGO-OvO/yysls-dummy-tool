import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const presets = JSON.parse(await readFile('templates/presets.json','utf8'))
const recording = JSON.parse(await readFile('examples/recording-sample.json','utf8'))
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
  await page.addInitScript(({ presets,recording })=>{
    const mock={
      presets, projects:JSON.parse(sessionStorage.getItem('qa-projects') || '[]'), tasks:[], runs:[], controls:{record:8,stop:9},warning:'',active:null,armed:false,
      recordings:[{ id:recording.id,name:recording.name,build:recording.project.build.name,created_at:recording.created_at,
        duration_us:recording.duration_us,reason:recording.reason,truncated:recording.truncated,count:recording.raw.length,motion:true }],
    }
    const cloned=value=>structuredClone(value)
    const listeners=new Map()
    const callbacks=new Map()
    let uid=0
    let detail
    const emit=(name,payload)=>{
      for (const callback of listeners.get(name)??[]) callbacks.get(callback)?.({event:name,id:callback,payload})
    }
    window.__wbqa=mock
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={
      transformCallback(fn){ callbacks.set(++uid,fn);return uid },
      async invoke(cmd,args={}){
        if (cmd==='plugin:event|listen'){
          listeners.set(args.event,[...(listeners.get(args.event)??[]),args.handler])
          return args.handler
        }
        if (cmd==='plugin:event|unlisten')return null
        if (cmd==='bootstrap')return cloned(mock)
        if (cmd==='list_windows')return [{hwnd:101,pid:202,title:'本地接收器 · 界面测试'}]
        if (cmd==='validate_project')return { count:4,duration_us:4_000_000 }
        if (cmd==='save_project'){
          mock.projects=[cloned(args.project),...mock.projects.filter(p=>p.id!==args.project.id)]
          sessionStorage.setItem('qa-projects',JSON.stringify(mock.projects))
          return cloned(args.project)
        }
        if (cmd==='recording_detail')return cloned(recording)
        if (cmd==='convert_recording'){
          const draft=cloned(recording.project)
          draft.id='converted-sample'
          draft.name='录制副本 · 界面测试'
          draft.rotation.nodes.at(-1).start_us=args.toUs-args.fromUs
          return draft
        }
        if (cmd==='save_task'){mock.tasks.unshift(cloned(args.task));return cloned(args.task)}
        if (cmd==='start_play'){
          const task=mock.tasks.find(t=>t.id===args.request.task_id)
          detail={ id:'test-run',task_id:task?.id??null,round:0,group:'A',created_at:'2026-11-27T00:00:00Z',
            target:args.request.target,snapshot:args.request.variant,protocol:args.request.protocol,
            plan:{events:[],duration_us:args.request.protocol.duration_us},
            report:{reason:'完成',elapsed_us:4_000_000,events:[],cleanup:[],metrics:{p50_us:24,p95_us:83,max_us:121,drift_us:12}},
            settlement:null }
          mock.runs=[{run:detail,exclusion:'待录入结算'}]
          setTimeout(()=>emit('operation',{kind:'play',id:detail.id}),150)
          return null
        }
        if (cmd==='run_detail')return cloned(detail)
        if (cmd==='save_settlement'){detail.settlement=cloned(args.settlement);mock.runs[0].exclusion='';return cloned(detail)}
        if (cmd==='compare'){
          const n=detail?.settlement?.dps??null
          return {a:{n:n===null?0:1,mean:n,median:n,min:n,max:n,target_percent:null},
            b:{n:0,mean:null,median:null,min:null,max:null,target_percent:null},change:null,csv:'DPS\n'+(n??'')}
        }
        throw Error('未实现的界面测试 IPC '+cmd)
      },
    }
  },{presets,recording})
  await page.goto('http://127.0.0.1:' + port)
  await page.getByRole('heading',{name:'排轴工作台'}).waitFor()
  await page.locator('.react-flow__node').first().waitFor()
  await page.getByLabel('按住时长',{exact:true}).waitFor()
  assert.equal(await page.getByLabel('按住时长',{exact:true}).inputValue(),'950')
  await page.screenshot({path:output+'/editor.png'})
  const setNum=async(label,value)=>{
    const field=page.getByLabel(label,{exact:true})
    await field.fill(value);await field.press('Enter')
  }
  await setNum('按住时长','951.25')
  await page.getByLabel('按住时长',{exact:true}).press('ArrowUp')
  assert.equal(await page.getByLabel('按住时长',{exact:true}).inputValue(),'952.25')
  await page.getByRole('button',{name:'保存方案',exact:true}).click()
  await page.getByText('方案已保存',{exact:true}).waitFor()
  const before=await page.evaluate(()=>JSON.stringify(window.__wbqa.projects[0].rotation.nodes))
  await page.getByRole('button',{name:'重新整理布局',exact:true}).click()
  await page.getByRole('button',{name:'保存方案',exact:true}).click()
  await page.getByText('方案已保存',{exact:true}).waitFor()
  await page.waitForFunction(()=>window.__wbqa.projects[0].rotation.layout.positions.charge.y !== 232)
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__wbqa.projects[0].rotation.nodes)),before)
  const nav=page.getByRole('navigation')
  await nav.getByRole('button',{name:'手打录制'}).click()
  await page.getByRole('button',{name:/蓄力与快速连点样例/}).click()
  await page.getByText('系统重复',{exact:true}).waitFor()
  await page.getByRole('button',{name:'生成可编辑轴'}).click()
  await page.getByRole('heading',{name:'排轴工作台'}).waitFor()
  await page.getByRole('button',{name:'保存方案',exact:true}).click()
  await page.waitForFunction(()=>window.__wbqa.projects.some(p=>p.id==='converted-sample'))
  await nav.getByRole('button',{name:'打桩测试'}).click()
  await page.getByLabel('目标窗口',{exact:true}).selectOption('101')
  await page.getByRole('button',{name:'A/B 交替'}).click()
  await page.getByRole('button',{name:'保存任务快照'}).click()
  await page.getByText('下一轮 A · 装备 A · 裂石·钧').waitFor()
  await page.getByLabel('装备与准备状态已就绪').check()
  await page.getByRole('button',{name:'开始下一轮'}).click()
  await page.getByRole('heading',{name:'轮次结算'}).waitFor()
  await page.getByLabel('总伤害',{exact:true}).fill('1234567')
  await page.getByLabel('DPS',{exact:true}).fill('10288')
  await page.getByLabel('实际结算时长 ms',{exact:true}).fill('5200')
  await page.getByRole('button',{name:'确认结算并保存'}).click()
  await page.getByText('结算已入库',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.__wbqa.runs[0].run.settlement.dps),10288)
  await page.screenshot({path:output+'/results.png'})
  await page.reload()
  await page.getByRole('heading',{name:'排轴工作台'}).waitFor()
  assert.equal(await page.getByLabel('打开方案').inputValue(),'converted-sample')
  assert.deepEqual(errors,[])
  console.log('Headless Edge UI passed: editor, layout, recording preview, A/B, settlement, reload.')
} finally {
  await browser?.close()
  server.kill()
}
