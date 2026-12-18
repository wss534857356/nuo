//! PUI1 numeric box layout. A layout owns reusable scratch space only.
//! Put `Layout::new()` in static storage on small stacks. No allocation or
//! recursion occurs during a request. All wire values are little-endian.
#![no_std]
#![forbid(unsafe_code)]

#[cfg(not(feature = "large"))]
pub const MAX_NODES: usize = 4096;
#[cfg(feature = "large")]
pub const MAX_NODES: usize = 16384;

const HEADER: usize = 16;
const RECORD: usize = 88;
const BOX_BYTES: usize = 16;
const MAX_DEPTH: u8 = 128;
const LIMIT: f32 = 1_000_000.0;
const ID_SLOTS: usize = 2 * MAX_NODES;
pub const INPUT_CAPACITY: usize = HEADER + MAX_NODES * RECORD;
pub const OUTPUT_CAPACITY: usize = MAX_NODES * BOX_BYTES;
const _: () = assert!(MAX_NODES <= u16::MAX as usize && ID_SLOTS.is_power_of_two());

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Error {
    Frame = 1,
    Style = 2,
    Tree = 3,
    Capacity = 4,
}

#[inline]
fn word(data: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ])
}

#[inline]
fn metric(data: &[u8], offset: usize) -> f32 {
    f32::from_bits(word(data, offset))
}

fn valid(value: f32) -> bool {
    (0.0..=LIMIT).contains(&value)
}

// Preserve the original comparison on ties, including signed zero.
fn larger(a: f64, b: f64) -> f64 {
    if a > b { a } else { b }
}

fn alignment(value: f32) -> Result<u8, Error> {
    match value {
        0.0 => Ok(0),
        1.0 => Ok(1),
        2.0 => Ok(2),
        3.0 => Ok(3),
        _ => Err(Error::Style),
    }
}

fn offset(align: u8, spare: f64) -> f64 {
    match align {
        1 => spare * 0.5,
        2 => spare,
        _ => 0.0,
    }
}

#[derive(Clone, Copy)]
struct Axis {
    requested: f32,
    min: f32,
    max: f32,
    intrinsic: f32,
    before: f32,
    after: f32,
    offset: f32,
    pos: f64,
    size: f64,
}

impl Axis {
    const ZERO: Self = Self {
        requested: 0.0,
        min: 0.0,
        max: 0.0,
        intrinsic: 0.0,
        before: 0.0,
        after: 0.0,
        offset: 0.0,
        pos: 0.0,
        size: 0.0,
    };

    fn read(p: &[u8], axis: usize) -> Result<Self, Error> {
        let shift = 4 * axis;
        let a = Self {
            requested: metric(p, 16 + shift),
            min: metric(p, 72 + shift),
            max: metric(p, 80 + shift),
            intrinsic: metric(p, 64 + shift),
            before: metric(p, if axis == 0 { 40 } else { 28 }),
            after: metric(p, if axis == 0 { 32 } else { 36 }),
            offset: metric(p, 56 + shift),
            ..Self::ZERO
        };
        if (a.requested != -1.0 && !valid(a.requested))
            || !valid(a.min)
            || (a.max != -1.0 && (!valid(a.max) || a.max < a.min))
            || !valid(a.intrinsic)
            || !valid(a.before)
            || !valid(a.after)
            || !(-LIMIT..=LIMIT).contains(&a.offset)
        {
            return Err(Error::Style);
        }
        Ok(a)
    }

    fn clamp(&self, value: f64) -> f64 {
        if self.max != -1.0 && value > self.max as f64 {
            self.max as f64
        } else {
            larger(self.min as f64, value)
        }
    }

    fn can_grow(&self) -> bool {
        self.max == -1.0 || self.size < self.max as f64
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Leaf,
    Row,
    Column,
    Stack,
    Paragraph,
}

#[derive(Clone, Copy)]
struct Node {
    axis: [Axis; 2],
    grow: f32,
    gap: f32,
    // Children always follow their parents, so zero terminates every chain.
    parent: u16,
    first: u16,
    next: u16,
    depth: u8,
    kind: Kind,
    absolute: bool,
    wraps: bool,
    align: u8,
    justify: u8,
}

impl Node {
    const ZERO: Self = Self {
        axis: [Axis::ZERO; 2],
        grow: 0.0,
        gap: 0.0,
        parent: 0,
        first: 0,
        next: 0,
        depth: 0,
        kind: Kind::Leaf,
        absolute: false,
        wraps: false,
        align: 0,
        justify: 0,
    };

    fn read(p: &[u8], previous: &[Node]) -> Result<Self, Error> {
        let kind = match word(p, 8) {
            0 => Kind::Leaf,
            1 => Kind::Row,
            2 => Kind::Column,
            3 => Kind::Stack,
            4 => Kind::Paragraph,
            _ => return Err(Error::Style),
        };
        let absolute = word(p, 12);
        if absolute > 1 {
            return Err(Error::Style);
        }
        let raw_parent = word(p, 4);
        let (parent, depth) = if previous.is_empty() {
            if raw_parent != u32::MAX {
                return Err(Error::Tree);
            }
            (0, 1)
        } else {
            let parent = previous.get(raw_parent as usize).ok_or(Error::Tree)?;
            if matches!(parent.kind, Kind::Leaf | Kind::Paragraph) {
                return Err(Error::Tree);
            }
            if parent.depth >= MAX_DEPTH {
                return Err(Error::Capacity);
            }
            (raw_parent as u16, parent.depth + 1)
        };
        let grow = metric(p, 24);
        let gap = metric(p, 44);
        if !valid(grow) || !valid(gap) {
            return Err(Error::Style);
        }
        Ok(Self {
            parent,
            depth,
            kind,
            absolute: absolute != 0,
            wraps: kind == Kind::Paragraph,
            grow,
            gap,
            align: alignment(metric(p, 48))?,
            justify: alignment(metric(p, 52))?,
            axis: [Axis::read(p, 0)?, Axis::read(p, 1)?],
            ..Self::ZERO
        })
    }

    fn flows_along(&self, d: usize) -> bool {
        (d == 0 && self.kind == Kind::Row) || (d == 1 && self.kind == Kind::Column)
    }

    fn measure(&self, nodes: &[Node], d: usize) -> f64 {
        let mut content = 0.0;
        let mut seen = false;
        let mut i = self.first;
        while i != 0 {
            let child = &nodes[i as usize];
            i = child.next;
            if child.absolute {
                continue;
            }
            let size = child.axis[d].size;
            if self.flows_along(d) {
                content += size + if seen { self.gap as f64 } else { 0.0 };
            } else {
                content = larger(content, size);
            }
            seen = true;
        }
        let a = &self.axis[d];
        let natural = larger(a.intrinsic as f64, content) + a.before as f64 + a.after as f64;
        a.clamp(if a.requested == -1.0 {
            natural
        } else {
            a.requested as f64
        })
    }

    fn shrinkable(&self) -> bool {
        self.wraps && !self.absolute && self.axis[0].requested < 0.0
    }

    fn shrink_text(&self, nodes: &mut [Node], free: f64) -> f64 {
        let mut capacity = 0.0;
        self.for_children(nodes, |child| {
            if child.shrinkable() {
                let a = &child.axis[0];
                capacity += a.size - a.min as f64;
            }
        });
        if capacity <= 0.0 {
            return free;
        }
        let ratio = larger(0.0, 1.0 + free / capacity);
        self.for_children(nodes, |child| {
            if child.shrinkable() {
                let a = &mut child.axis[0];
                let min = a.min as f64;
                a.size = min + (a.size - min) * ratio;
            }
        });
        if free < -capacity {
            free + capacity
        } else {
            0.0
        }
    }

    #[inline]
    fn for_children(&self, nodes: &mut [Node], mut visit: impl FnMut(&mut Node)) {
        let mut i = self.first;
        while i != 0 {
            let child = &mut nodes[i as usize];
            i = child.next;
            visit(child);
        }
    }

    // A pass either freezes at least one more child at its maximum or
    // distributes all remaining space. Recompute weight after each freeze.
    fn distribute(&self, nodes: &mut [Node], d: usize, mut free: f64) -> f64 {
        while free > 0.0 {
            let mut weight = 0.0;
            self.for_children(nodes, |c| {
                if !c.absolute && c.axis[d].can_grow() {
                    weight += c.grow as f64;
                }
            });
            if weight == 0.0 {
                break;
            }
            let unit = free / weight;
            let mut capped = false;
            self.for_children(nodes, |c| {
                let a = &mut c.axis[d];
                if c.absolute || c.grow == 0.0 || a.max == -1.0 || !a.can_grow() {
                    return;
                }
                let room = a.max as f64 - a.size;
                if room <= unit * c.grow as f64 {
                    free -= room;
                    a.size = a.max as f64;
                    capped = true;
                }
            });
            if !capped {
                self.for_children(nodes, |c| {
                    let a = &mut c.axis[d];
                    if !c.absolute && a.can_grow() {
                        a.size += unit * c.grow as f64;
                    }
                });
                return 0.0;
            }
        }
        free
    }

    fn arrange(&self, nodes: &mut [Node], d: usize) {
        let parent = &self.axis[d];
        let inner = larger(
            0.0,
            parent.size - parent.before as f64 - parent.after as f64,
        );
        let flow = self.flows_along(d);
        let mut cursor = parent.pos + parent.before as f64;
        let mut gap = self.gap as f64;
        if flow {
            let mut count = 0usize;
            let mut free = inner;
            self.for_children(nodes, |c| {
                if !c.absolute {
                    free -= c.axis[d].size + if count != 0 { gap } else { 0.0 };
                    count += 1;
                }
            });
            if free < 0.0 && d == 0 && self.wraps {
                free = self.shrink_text(nodes, free);
            }
            free = self.distribute(nodes, d, free);
            cursor += offset(self.justify, free);
            if self.justify == 3 && count > 1 && free > 0.0 {
                gap += free / (count - 1) as f64;
            }
        }
        self.for_children(nodes, |child| {
            let a = &mut child.axis[d];
            if child.absolute {
                a.pos = parent.pos + a.offset as f64;
            } else if flow {
                a.pos = cursor;
                cursor += a.size + gap;
            } else {
                let vertical_stack = self.kind == Kind::Stack && d == 1;
                if !vertical_stack && self.align == 3 && a.requested == -1.0 {
                    a.size = a.clamp(inner);
                }
                if d == 0 && child.wraps && a.requested < 0.0 && a.size > inner {
                    a.size = a.clamp(inner);
                }
                let align = if vertical_stack {
                    self.justify
                } else {
                    self.align
                };
                a.pos = cursor + offset(align, inner - a.size);
            }
        });
    }
}

/// Reusable fixed-size PUI1 workspace, independent of the input and output
/// buffers. Initialize statically to keep the arrays off the call stack.
pub struct Layout {
    nodes: [Node; MAX_NODES],
    ids: [u32; ID_SLOTS],
}

impl Layout {
    pub const fn new() -> Self {
        Self {
            nodes: [Node::ZERO; MAX_NODES],
            ids: [0; ID_SLOTS],
        }
    }

    fn insert(&mut self, id: u32) -> Result<(), Error> {
        if id == 0 {
            return Err(Error::Tree);
        }
        let mask = ID_SLOTS - 1;
        let mut i = (id ^ (id >> 16)).wrapping_mul(0x9e3779b1) as usize & mask;
        // There is always an empty bucket: this table is at most half full.
        while self.ids[i] != 0 {
            if self.ids[i] == id {
                return Err(Error::Tree);
            }
            i = (i + 1) & mask;
        }
        self.ids[i] = id;
        Ok(())
    }

    /// Return the valid output length. All validation precedes publication,
    /// so errors leave the entire previous result untouched.
    pub fn compute(&mut self, input: &[u8], output: &mut [u8]) -> Result<usize, Error> {
        if input.len() < HEADER || input.len() > INPUT_CAPACITY || &input[..4] != b"PUI1" {
            return Err(Error::Frame);
        }
        let count = word(input, 4) as usize;
        if count > MAX_NODES {
            return Err(Error::Capacity);
        }
        let used = count * BOX_BYTES;
        if count == 0 || input.len() != HEADER + count * RECORD || output.len() < used {
            return Err(Error::Frame);
        }
        let width = metric(input, 8);
        let height = metric(input, 12);
        if !valid(width) || !valid(height) {
            return Err(Error::Style);
        }
        self.ids.fill(0);
        for (i, p) in input[HEADER..].chunks_exact(RECORD).enumerate() {
            self.insert(word(p, 0))?;
            self.nodes[i] = Node::read(p, &self.nodes[..i])?;
        }
        let nodes = &mut self.nodes[..count];
        // Prepend children while walking backwards. A node's complete child
        // chain is in paint order even when sibling subtrees are interleaved.
        for i in (1..count).rev() {
            for d in 0..2 {
                nodes[i].axis[d].size = nodes[i].measure(nodes, d);
            }
            let (parents, rest) = nodes.split_at_mut(i);
            let child = &mut rest[0];
            let parent = &mut parents[child.parent as usize];
            if child.shrinkable() {
                parent.wraps = true;
            }
            child.next = parent.first;
            parent.first = i as u16;
        }
        nodes[0].axis[0].size = width as f64;
        nodes[0].axis[1].size = height as f64;
        for (i, record) in output[..used].chunks_exact_mut(BOX_BYTES).enumerate() {
            // A single local copy avoids aliasing the mutable child list.
            let node = nodes[i];
            if node.first != 0 {
                node.arrange(nodes, 0);
                node.arrange(nodes, 1);
            }
            let [x, y] = node.axis;
            for (field, value) in record
                .chunks_exact_mut(4)
                .zip([x.pos, y.pos, x.size, y.size])
            {
                field.copy_from_slice(&(value as f32).to_le_bytes());
            }
        }
        Ok(used)
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::sync::Mutex;

    static LAYOUT: Mutex<Layout> = Mutex::new(Layout::new());

    fn put(frame: &mut [u8], offset: usize, value: u32) {
        frame[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    fn prop(frame: &mut [u8], node: usize, offset: usize, value: f32) {
        put(frame, HEADER + node * RECORD + offset, value.to_bits());
    }
    fn tree(frame: &mut [u8], width: f32, height: f32, nodes: &[(u32, u32)]) {
        frame[..4].copy_from_slice(b"PUI1");
        put(frame, 4, nodes.len() as u32);
        put(frame, 8, width.to_bits());
        put(frame, 12, height.to_bits());
        for (i, &(parent, kind)) in nodes.iter().enumerate() {
            let p = HEADER + i * RECORD;
            put(frame, p, i as u32 + 1);
            put(frame, p + 4, parent);
            put(frame, p + 8, kind);
            for k in [16, 20, 80, 84] {
                prop(frame, i, k, -1.0);
            }
        }
    }
    fn rect(out: &[u8], i: usize) -> [f32; 4] {
        [0, 4, 8, 12].map(|offset| metric(out, i * BOX_BYTES + offset))
    }

    #[test]
    fn nested_paragraph_shrinks_and_only_writes_the_used_prefix() {
        let mut layout = LAYOUT.lock().unwrap();
        let mut frame = [0; HEADER + 4 * RECORD];
        tree(
            &mut frame,
            170.,
            200.,
            &[(u32::MAX, 1), (0, 0), (0, 2), (2, 4)],
        );
        prop(&mut frame, 0, 44, 10.);
        prop(&mut frame, 1, 16, 60.);
        prop(&mut frame, 1, 20, 36.);
        prop(&mut frame, 2, 32, 5.);
        prop(&mut frame, 2, 40, 5.);
        prop(&mut frame, 3, 64, 420.);
        prop(&mut frame, 3, 68, 60.);
        let mut out = [0xa5; 4 * BOX_BYTES + 3];
        assert_eq!(layout.compute(&frame, &mut out), Ok(64));
        assert_eq!(rect(&out, 0), [0., 0., 170., 200.]);
        assert_eq!(rect(&out, 1), [0., 0., 60., 36.]);
        assert_eq!(rect(&out, 2), [70., 0., 100., 60.]);
        assert_eq!(rect(&out, 3), [75., 0., 90., 60.]);
        assert_eq!(&out[64..], &[0xa5; 3]);
    }

    #[test]
    fn capped_growth_and_an_interleaved_absolute_child() {
        let mut layout = LAYOUT.lock().unwrap();
        let mut frame = [0; HEADER + 4 * RECORD];
        tree(
            &mut frame,
            99.5,
            30.,
            &[(u32::MAX, 1), (0, 3), (0, 0), (1, 0)],
        );
        prop(&mut frame, 0, 44, 1.25);
        prop(&mut frame, 0, 48, 3.);
        prop(&mut frame, 1, 24, 2.);
        prop(&mut frame, 1, 80, 30.);
        prop(&mut frame, 2, 24, 1.);
        put(&mut frame, HEADER + 3 * RECORD + 12, 1);
        prop(&mut frame, 3, 56, -2.5);
        prop(&mut frame, 3, 60, 5.);
        prop(&mut frame, 3, 16, 300.);
        prop(&mut frame, 3, 20, 10.);
        let mut out = [0; 4 * BOX_BYTES];
        layout.compute(&frame, &mut out).unwrap();
        assert_eq!(rect(&out, 1), [0., 0., 30., 30.]);
        assert_eq!(rect(&out, 2), [31.25, 0., 68.25, 30.]);
        assert_eq!(rect(&out, 3), [-2.5, 5., 300., 10.]);
    }

    #[test]
    fn invalid_wire_data_never_publishes_partial_output() {
        let mut layout = LAYOUT.lock().unwrap();
        let mut frame = [0; HEADER + 2 * RECORD];
        tree(&mut frame, 100., 100., &[(u32::MAX, 2), (0, 0)]);
        let mut out = [0x7f; 2 * BOX_BYTES];
        assert_eq!(layout.compute(&frame, &mut out[..31]), Err(Error::Frame));
        assert_eq!(layout.compute(&frame[..15], &mut out), Err(Error::Frame));
        prop(&mut frame, 1, 64, f32::NAN);
        assert_eq!(layout.compute(&frame, &mut out), Err(Error::Style));
        put(&mut frame, HEADER + RECORD, 1);
        assert_eq!(layout.compute(&frame, &mut out), Err(Error::Tree));
        put(&mut frame, 4, MAX_NODES as u32 + 1);
        assert_eq!(layout.compute(&frame, &mut out), Err(Error::Capacity));
        assert_eq!(out, [0x7f; 2 * BOX_BYTES]);
    }
}
