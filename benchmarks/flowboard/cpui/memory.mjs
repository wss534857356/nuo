import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'

// Only the page's renderer is in scope. Even a fresh single-tab Edge can have
// spare renderers, so neither the largest process nor the newest PID is safe.
async function rendererPid(browser, page) {
  const cdp = await browser.newBrowserCDPSession()
  const marker = 'cpui-' + randomUUID()
  const marked = new Set()
  try {
    cdp.on('Tracing.dataCollected', ({ value }) => {
      for (const event of value) if (event.name === marker) marked.add(event.pid)
    })
    await cdp.send('Tracing.start', { categories: '-*,blink.user_timing', transferMode: 'ReportEvents' })
    try {
      await page.evaluate(name => {
        performance.mark(name)
        performance.clearMarks(name)
      }, marker)
    } finally {
      await Promise.all([
        once(cdp, 'Tracing.tracingComplete', { signal: AbortSignal.timeout(10000) }),
        cdp.send('Tracing.end'),
      ])
    }
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
    const matches = processInfo.filter(p => p.type === 'renderer' && marked.has(p.id))
    if (matches.length !== 1) throw Error('Could not identify a unique live renderer for the benchmark page')
    return matches[0].id
  } finally {
    await cdp.detach()
  }
}

// Win32 PROCESS_MEMORY_COUNTERS_EX, using pointer-sized counters. PrivateUsage
// is private committed memory. WorkingSetSize also counts resident shared pages.
function windowsCounters() {
  if (process.platform !== 'win32') throw Error('Renderer memory measurement requires Windows')
  const koffi = createRequire(new URL('../../../runtime/package.json', import.meta.url))('koffi')
  const counters = koffi.struct({
    cb: 'uint32_t', PageFaultCount: 'uint32_t',
    PeakWorkingSetSize: 'size_t', WorkingSetSize: 'size_t',
    QuotaPeakPagedPoolUsage: 'size_t', QuotaPagedPoolUsage: 'size_t',
    QuotaPeakNonPagedPoolUsage: 'size_t', QuotaNonPagedPoolUsage: 'size_t',
    PagefileUsage: 'size_t', PeakPagefileUsage: 'size_t', PrivateUsage: 'size_t',
  })
  const kernel = koffi.load('kernel32.dll')
  const open = kernel.func('void* __stdcall OpenProcess(uint32_t, int, uint32_t)')
  const close = kernel.func('int __stdcall CloseHandle(void*)')
  const memory = kernel.func('int __stdcall K32GetProcessMemoryInfo(void*, void*, uint32_t)')
  const times = kernel.func('int __stdcall GetProcessTimes(void*, void*, void*, void*, void*)')
  const error = kernel.func('uint32_t __stdcall GetLastError()')
  return pid => {
    const handle = open(0x1000, 0, pid) // PROCESS_QUERY_LIMITED_INFORMATION
    if (!handle) throw Error('OpenProcess failed for renderer ' + pid + ': ' + error())
    const bytes = Buffer.alloc(koffi.sizeof(counters))
    const [start, end, system, user] = Array.from({ length: 4 }, () => Buffer.alloc(8))
    return {
      read() {
        if (!memory(handle, bytes, bytes.length)) throw Error('K32GetProcessMemoryInfo failed: ' + error())
        if (!times(handle, start, end, system, user)) throw Error('GetProcessTimes failed: ' + error())
        if (end.readBigUInt64LE()) throw Error('Renderer exited during measurement')
        const stats = koffi.decode(bytes, counters)
        return {
          pid,
          privateMiB: Number(stats.PrivateUsage) / 1048576,
          workingSetMiB: Number(stats.WorkingSetSize) / 1048576,
          // Cumulative process kernel + user CPU across all threads in 100 ns units.
          // Subtract over a whole gesture series because Windows accounting is coarse.
          cpuMs: Number(system.readBigUInt64LE() + user.readBigUInt64LE()) / 10000,
        }
      },
      close() { close(handle) },
    }
  }
}

// Bind after navigation, before measuring. A new top-level navigation may
// switch renderers, so rebind once and take a fresh baseline for that route.
let openCounters
export async function monitor(browser, page) {
  openCounters ??= windowsCounters()
  let counters, disposed = false, revision = 0
  function invalidate(frame) {
    if (frame !== page.mainFrame()) return
    revision++
    counters?.close()
    counters = undefined
  }
  function dispose() {
    if (disposed) return
    disposed = true
    page.off('framenavigated', invalidate)
    page.off('close', dispose)
    invalidate(page.mainFrame())
  }
  async function bind() {
    const before = revision
    if (disposed || page.isClosed()) throw Error('Renderer monitor closed')
    const pid = await rendererPid(browser, page)
    if (before !== revision) throw Error('Page changed during renderer identification')
    counters = openCounters(pid)
  }
  page.on('framenavigated', invalidate)
  page.on('close', dispose)
  try { await bind() } catch (error) { dispose(); throw error }
  return {
    async sample() {
      if (!counters) await bind()
      return counters.read()
    },
    dispose,
  }
}
