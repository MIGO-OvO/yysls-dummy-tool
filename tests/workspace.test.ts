import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseTarget, saveQueue, type SaveStatus } from '../src/workspace'

test('game titles are detected while a saved target follows its new handle', () => {
  const titles = ['燕云十六声 - Microsoft Edge','燕云十六声启动器','燕云十六声','YY SLS checker','yysls.exe','WWM - DX12','Where Winds Meet']
  const windows = titles.map((title, i) => ({ hwnd:i+1, pid:101+i, title }))
  assert.equal(chooseTarget(windows, null), windows[2])
  for (const game of windows.slice(4)) assert.equal(chooseTarget([windows[0], game], null), game)
  const preferred = { hwnd:42, pid:10, title:'本地接收窗口' }
  const restarted = { ...preferred, hwnd:8, pid:35 }
  assert.equal(chooseTarget([...windows, restarted], preferred), restarted)
  assert.equal(chooseTarget(windows.slice(0,2), null), undefined)
})

test('save queue keeps latest edits for each scope and waits through an in-flight write', async () => {
  const values: string[] = []
  const queue = saveQueue(() => {})
  let release!: () => void
  const first = new Promise<void>(resolve => { release = resolve })
  queue.schedule('axis-a', async () => {
    await first
    values.push('a1')
  })
  const flushed = queue.flush()
  queue.schedule('axis-a', async () => { values.push('a2') })
  queue.schedule('axis-b', async () => { values.push('b1') })
  queue.schedule('axis-a', async () => { values.push('a3') })
  release()
  await flushed
  assert.deepEqual(values, ['a1', 'a3', 'b1'])
})

test('a failed autosave leaves a visible error and can be flushed again', async () => {
  let status: SaveStatus | undefined
  const queue = saveQueue(next => { status = next })
  let tries = 0
  queue.schedule('workspace:target', async () => {
    if (++tries === 1) throw new Error('sqlite busy')
  })
  await assert.rejects(queue.flush(), /sqlite busy/)
  assert.match(status?.error ?? '', /sqlite busy/)
  await queue.flush(true)
  assert.equal(tries, 2)
  assert.deepEqual(status, { saving: false, error: '' })
})
