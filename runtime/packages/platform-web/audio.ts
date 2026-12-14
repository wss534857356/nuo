// One scheduled system chime. Timing belongs to the audio clock so a
// throttled JS event loop is not responsible for the first audible sample.
export function createAudio() {
  let context: AudioContext | undefined
  let deadline: number | null = null
  let scheduled: number | null = null
  let pending = false
  let unlocked = false
  let completing = false
  const voices = new Set<OscillatorNode>()

  function stop() {
    for (const osc of voices) osc.stop()
    voices.clear()
    scheduled = null
  }
  function chord(ctx: AudioContext, at: number) {
    for (const [i, hz] of [659.25, 783.99, 987.77, 1318.51].entries()) {
      const t = at + i * .19
      const osc = ctx.createOscillator()
      const volume = ctx.createGain()
      osc.frequency.value = hz
      volume.gain.setValueAtTime(0, t)
      volume.gain.linearRampToValueAtTime(.155, t + .015)
      volume.gain.exponentialRampToValueAtTime(.0001, t + 1.15)
      osc.connect(volume).connect(ctx.destination)
      osc.onended = () => {
        voices.delete(osc)
        osc.disconnect()
        volume.disconnect()
      }
      osc.start(t)
      osc.stop(t + 1.2)
      voices.add(osc)
    }
  }
  function arm() {
    const ctx = context
    if (!ctx || ctx.state !== 'running') return
    if (pending) {
      pending = false
      chord(ctx, ctx.currentTime + .01)
    } else if (deadline !== null) {
      const when = ctx.currentTime + (deadline - Date.now()) / 1000
      if (when <= ctx.currentTime || (scheduled !== null && Math.abs(when - scheduled) < .2)) return
      stop()
      scheduled = when
      chord(ctx, when)
    }
  }
  function unlock() {
    unlocked = true
    if (!context && deadline === null && !pending) return
    try {
      if (!context || context.state === 'closed') {
        context = new AudioContext()
        context.onstatechange = arm
      }
      if (context.state !== 'running') void context.resume().then(arm).catch(() => {})
      else arm()
    } catch { /* Keep native controls usable when audio is unavailable. */ }
  }
  function cancel() {
    pending = false
    deadline = null
    stop()
  }
  function schedule(at: number | null) {
    if (at === null) {
      // ring() and clearing its schedule can occur in the same update.
      if (!completing) cancel()
      completing = false
      return
    }
    completing = false
    if (deadline !== at) cancel()
    deadline = at
    if (unlocked) unlock()
  }
  function ring() {
    completing = true
    const ctx = context
    deadline = null
    // If an interrupted audio clock has not reached the scheduled note,
    // play it once on resume. Never replay a chime that already started.
    if (!ctx || ctx.state !== 'running') {
      pending = !ctx || scheduled === null || scheduled > ctx.currentTime
      stop()
      if (!ctx && unlocked) unlock()
      return
    }
    if (scheduled === null || scheduled > ctx.currentTime + .2) {
      stop()
      chord(ctx, ctx.currentTime + .01)
    }
    scheduled = null
  }
  function close() {
    cancel()
    if (!context) return
    context.onstatechange = null
    void context.close().catch(() => {})
    context = undefined
    unlocked = false
  }
  return { unlock, schedule, ring, close, needsGesture: () => !unlocked && (deadline !== null || pending) }
}
