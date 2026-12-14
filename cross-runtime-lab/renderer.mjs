import React from 'react';
import Reconciler from 'react-reconciler';
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js';

// The demo only supports a flat list of rectangle leaves.
const ctx = {};
const noop = () => {};
const no = () => false;
let priority = NoEventPriority;
function remove(root, node) {
  const index = root.nodes.indexOf(node);
  if (index !== -1) root.nodes.splice(index, 1);
}

const renderer = Reconciler({
  rendererPackageName: 'react-cross-runtime-lab', rendererVersion: '0.1.0',
  supportsMutation: true, isPrimaryRenderer: false,
  getRootHostContext: () => ctx, getChildHostContext: () => ctx,
  getPublicInstance: node => node, prepareForCommit: () => null,
  shouldSetTextContent: no, finalizeInitialChildren: no,
  createInstance(type, props) {
    if (type !== 'rect' || props.children != null) throw Error('Expected a rectangle leaf');
    return { props }; // Render may be abandoned. No messages leave JS here.
  },
  createTextInstance() { throw Error('No text in this probe'); },
  clearContainer(root) { root.nodes.length = 0; },
  appendChildToContainer(root, node) { remove(root, node); root.nodes.push(node); },
  insertInContainerBefore(root, node, before) {
    remove(root, node);
    root.nodes.splice(root.nodes.indexOf(before), 0, node);
  },
  removeChildFromContainer: remove,
  commitUpdate(node, type, oldProps, props) { node.props = props; },
  resetAfterCommit(root) {
    const data = [1, 1, ++root.revision];
    const handlers = new Map();
    for (const { props: r } of root.nodes) {
      data.push(r.id, r.x, r.y, r.width, r.height);
      if (r.onPress) handlers.set(r.id, r.onPress);
    }
    root.handlers = handlers;
    root.publish(Uint32Array.from(data)); // Queue one snapshot. Don't wait for IPC.
  },
  setCurrentUpdatePriority: value => { priority = value; },
  getCurrentUpdatePriority: () => priority,
  resolveUpdatePriority: () => priority || DefaultEventPriority,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, noTimeout: -1,
  supportsMicrotasks: true, scheduleMicrotask: queueMicrotask,
  trackSchedulerEvent: noop, resolveEventType: () => null, resolveEventTimeStamp: () => -1,
  detachDeletedInstance: noop, shouldAttemptEagerTransition: no,
  maySuspendCommit: no, maySuspendCommitOnUpdate: no, maySuspendCommitInSyncRender: no,
  // The probe owns no async assets or host view transitions.
  startSuspendingCommit: () => ({}), suspendOnActiveViewTransition: noop,
  waitForCommitToBeReady: () => null,
  NotPendingTransition: null, HostTransitionContext: React.createContext(null)
});

export function createScene(publish) {
  const host = { nodes: [], revision: 0, handlers: new Map(), publish };
  const fail = error => { throw error; };
  const root = renderer.createContainer(host, ConcurrentRoot, null, false, null, '',
    fail, fail, fail, null);
  // Synchronous React flushes only make the test deterministic.
  return {
    render(element) {
      renderer.updateContainerSync(element, root, null, null);
      renderer.flushSyncWork();
    },
    press(revision, id) {
      if (revision !== host.revision || !host.handlers.has(id)) return false;
      renderer.flushSyncFromReconciler(host.handlers.get(id));
      return true;
    }
  };
}
