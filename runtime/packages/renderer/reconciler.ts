import { createContext, type ReactNode } from 'react'
import Reconciler from 'react-reconciler'
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js'

export interface TreeNode {
  type: string
  token: number
  props: Record<string, unknown>
  hidden: boolean
  children: TreeNode[]
}
interface Container {
  children: TreeNode[]
  submit(children: TreeNode[]): void
  nextToken: number
}
type Parent = Container | TreeNode
function remove(container: Parent, instance: TreeNode) {
  const i = container.children.indexOf(instance)
  if (i !== -1) container.children.splice(i, 1)
}
function move(container: Parent, instance: TreeNode, before?: TreeNode) {
  if (instance === before) return
  remove(container, instance)
  const at = before ? container.children.indexOf(before) : container.children.length
  if (at < 0) throw Error('Unknown sibling')
  container.children.splice(at, 0, instance)
}
const noop = () => {}
const no = () => false
function unsupported(): never { throw Error('Use a Text component for plain text. Portals are not supported.') }

type Config = Reconciler.HostConfig<string, TreeNode['props'], Container, TreeNode, never, never,
  never, never, never, TreeNode, object, never, ReturnType<typeof setTimeout>, -1, null,
  object, never, never, never, never>

// This is the only dependency on the experimental React renderer API.
// Keep speculative nodes local. Only resetAfterCommit publishes a new tree.
export function createRenderer() {
  let priority: number = NoEventPriority
  const context = {}
  const config: Config = {
    rendererPackageName: '@paper/renderer',
    rendererVersion: '0.2.0', isPrimaryRenderer: true,
    supportsMutation: true, supportsPersistence: false, supportsHydration: false,
    getRootHostContext: () => context, getChildHostContext: () => context,
    extraDevToolsConfig: null, bindToConsole: () => noop,
    getInstanceFromNode: () => null, getInstanceFromScope: () => null,
    beforeActiveInstanceBlur: noop, afterActiveInstanceBlur: noop,
    preparePortalMount: unsupported, prepareScopeUpdate: unsupported,
    resetFormInstance: unsupported, getSuspendedCommitReason: () => null,
    preloadInstance: () => true, suspendInstance: noop,
    requestPostPaintCallback: fn => { setTimeout(() => fn(Date.now()), 0) },
    getPublicInstance: (node: TreeNode) => node,
    prepareForCommit: () => null,
    createInstance(type: string, props: TreeNode['props'], root: Container): TreeNode {
      return { type, token: ++root.nextToken, props, hidden: false, children: [] }
    },
    createTextInstance: unsupported,
    appendInitialChild(parent, child) { parent.children.push(child) },
    appendChild: (parent,child) => move(parent,child),
    insertBefore: move, removeChild: remove,
    shouldSetTextContent: no, finalizeInitialChildren: no,
    clearContainer(root: Container) { root.children.length = 0 },
    appendChildToContainer: (root, node) => move(root, node),
    insertInContainerBefore: move, removeChildFromContainer: remove,
    commitUpdate(node, type, old, props) {
      node.props = props
    },
    hideInstance(node) { node.hidden = true },
    unhideInstance(node) { node.hidden = false },
    resetAfterCommit(root: Container) {
      root.submit(root.children.filter(node => !node.hidden))
    },
    setCurrentUpdatePriority: (p: number) => { priority = p },
    getCurrentUpdatePriority: () => priority,
    resolveUpdatePriority: () => priority || DefaultEventPriority,
    scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, noTimeout: -1,
    supportsMicrotasks: true, scheduleMicrotask: queueMicrotask,
    trackSchedulerEvent: noop, resolveEventType: () => null, resolveEventTimeStamp: () => -1,
    detachDeletedInstance: noop, shouldAttemptEagerTransition: no,
    maySuspendCommit: no, maySuspendCommitOnUpdate: no, maySuspendCommitInSyncRender: no,
    startSuspendingCommit: () => ({}), suspendOnActiveViewTransition: noop,
    waitForCommitToBeReady: () => null,
    NotPendingTransition: null, HostTransitionContext: createContext(null),
  }
  const renderer = Reconciler(config)

  return function mount(publish: Container['submit'], error: (error: Error) => void) {
    const onError = (e: unknown) => error(e instanceof Error ? e : Error(String(e)))
    let closed = false
    const host: Container = {
      children: [], nextToken: 0,
      submit(children) {
        if (!closed) try { publish(children) } catch (e) { onError(e) }
      },
    }
    const root = renderer.createContainer(host, ConcurrentRoot, null, false, null, '',
      onError, onError, onError, noop, null)
    return {
      render(node: ReactNode) {
        if (!closed) renderer.updateContainer(node, root, null, null)
      },
      event(fn: () => void) {
        if (!closed) renderer.flushSyncFromReconciler(fn)
      },
      dispose() {
        if (closed) return
        closed = true
        renderer.updateContainerSync(null, root, null, null)
        renderer.flushSyncWork()
      },
    }
  }
}
