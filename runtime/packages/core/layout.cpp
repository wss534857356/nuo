#define PUI_BUILD
#include "layout.h"

namespace {
using Word = uint32_t;
using Byte = uint8_t;
static_assert(sizeof(float) == 4);

constexpr Word MaxNodes = 4096;
constexpr Word MaxDepth = 128;  // Inclusive of the root.
constexpr Word Header = 16;
constexpr Word Stride = 88;
constexpr Word None = 0xffffffffu;
constexpr float Limit = 1000000.f;
constexpr int FrameError = 1, StyleError = 2, TreeError = 3, CapacityError = 4;
enum Kind : Word { Leaf, Row, Column, Stack, Paragraph };

alignas(4) Byte input[Header + Stride * MaxNodes];
alignas(4) Byte output[16 * MaxNodes];

Word u32(const Byte* p) {
    return Word(p[0]) | (Word(p[1]) << 8) | (Word(p[2]) << 16) | (Word(p[3]) << 24);
}

// Copy the bit pattern without aliasing a wire buffer as a struct.
template <typename To, typename From> To bits(From value) {
    static_assert(sizeof(To) == sizeof(From));
    To result;
    auto* out = reinterpret_cast<unsigned char*>(&result);
    const auto* src = reinterpret_cast<const unsigned char*>(&value);
    for (Word i = 0; i < sizeof(To); ++i) out[i] = src[i];
    return result;
}

float f32(const Byte* p) { return bits<float>(u32(p)); }
void write(Byte* p, double value) {
    const Word word = bits<Word>(float(value));
    for (Word i = 0; i < 4; ++i) p[i] = Byte(word >> (8 * i));
}

double larger(double a, double b) { return a > b ? a : b; }
bool valid(float n) { return n >= 0 && n <= Limit; }
bool alignment(float n) { return n == 0 || n == 1 || n == 2 || n == 3; }

struct Axis {
    float requested, minimum, maximum, intrinsic, before, after, offset;
    double position, size;

    bool read(const Byte* p, Word axis) {
        const Byte* pair = p + 4 * axis;
        requested = f32(pair+16);
        minimum = f32(pair+72);
        maximum = f32(pair+80);
        intrinsic = f32(pair+64);
        before = f32(p + (axis == 0 ? 40 : 28)); // left / top
        after = f32(p + (axis == 0 ? 32 : 36));  // right / bottom
        offset = f32(pair+56);
        return (requested == -1 || valid(requested)) && valid(minimum) &&
               (maximum == -1 || (valid(maximum) && maximum >= minimum)) &&
               valid(intrinsic) && valid(before) && valid(after) &&
               offset >= -Limit && offset <= Limit;
    }
    double clamp(double value) const {
        if (maximum != -1 && value > maximum) return maximum;
        return larger(minimum, value);
    }
    double inner() const { return larger(0, size - before - after); }
    bool canGrow() const { return maximum == -1 || size < maximum; }
};

struct Node {
    Word parent, depth, kind, absolute, first, next;
    bool wraps;
    float grow, gap, align, justify;
    Axis axis[2]; // horizontal, vertical

    bool flowsAlong(Word d) const { return (d == 0 && kind == Row) || (d == 1 && kind == Column); }
};

Node nodes[MaxNodes];
Word ids[2 * MaxNodes];

bool insertId(Word id) {
    if (!id) return false;
    // Fixed size, at most half full, cleared per request.
    constexpr Word mask = 2 * MaxNodes - 1;
    Word i = ((id ^ (id >> 16)) * 0x9e3779b1u) & mask;
    while (ids[i]) {
        if (ids[i] == id) return false;
        i = (i+1) & mask;
    }
    ids[i] = id;
    return true;
}

int decode(Word index) {
    Node& n = nodes[index];
    const Byte* p = input + Header + index * Stride;
    if (!insertId(u32(p))) return TreeError;
    n.parent = u32(p+4);
    n.kind = u32(p+8);
    n.absolute = u32(p+12);
    n.first = n.next = None;
    if (n.kind > Paragraph || n.absolute > 1) return StyleError;
    n.wraps = n.kind == Paragraph;
    if (index == 0) {
        if (n.parent != None) return TreeError;
        n.depth = 1;
    } else {
        if (n.parent >= index || nodes[n.parent].kind == Leaf || nodes[n.parent].kind == Paragraph) return TreeError;
        n.depth = nodes[n.parent].depth + 1;
        if (n.depth > MaxDepth) return CapacityError;
    }
    n.grow = f32(p+24);
    n.gap = f32(p+44);
    n.align = f32(p+48);
    n.justify = f32(p+52);
    if (!valid(n.grow) || !valid(n.gap) || !alignment(n.align) || !alignment(n.justify) ||
        !n.axis[0].read(p, 0) || !n.axis[1].read(p, 1)) return StyleError;
    return 0;
}

// Children have already been measured, even for interleaved sibling subtrees.
void measure(Node& n) {
    for (Word d = 0; d < 2; ++d) {
        Axis& a = n.axis[d];
        double content = 0;
        Word count = 0;
        for (Word i = n.first; i != None; i = nodes[i].next) {
            const Node& child = nodes[i];
            if (child.absolute) continue;
            const double size = child.axis[d].size;
            if (n.flowsAlong(d)) content += size + (count ? n.gap : 0);
            else content = larger(content, size);
            ++count;
        }
        const double natural = larger(a.intrinsic, content) + a.before + a.after;
        a.size = a.clamp(a.requested == -1 ? natural : a.requested);
    }
}

// Negative space is absorbed only by auto-width paragraph subtrees. Keep
// fixed controls and minWidth intact. Heights do not participate in this pass.
double shrinkText(const Node& row, double free) {
    double capacity = 0;
    for (Word i = row.first; i != None; i = nodes[i].next) {
        const auto& child = nodes[i];
        const auto& a = child.axis[0];
        if (child.wraps && !child.absolute && a.requested < 0) capacity += a.size - a.minimum;
    }
    if (capacity <= 0) return free;
    const double ratio = larger(0, 1 + free / capacity);
    for (Word i = row.first; i != None; i = nodes[i].next) {
        auto& child = nodes[i];
        auto& a = child.axis[0];
        if (child.wraps && !child.absolute && a.requested < 0)
            a.size = a.minimum + (a.size - a.minimum) * ratio;
    }
    return free < -capacity ? free + capacity : 0;
}

// Redistribute a capped child's unused share. Each pass either freezes at
// least one item at its maximum or resolves all remaining flexible items.
double distribute(const Node& n, Word d, double free) {
    while (free > 0) {
        double weight = 0;
        for (Word i = n.first; i != None; i = nodes[i].next) {
            const auto& c = nodes[i];
            if (!c.absolute && c.axis[d].canGrow()) weight += c.grow;
        }
        if (weight == 0) break;
        const double unit = free / weight;
        bool capped = false;
        for (Word i = n.first; i != None; i = nodes[i].next) {
            auto& c = nodes[i];
            auto& a = c.axis[d];
            if (c.absolute || !c.grow || a.maximum == -1 || !a.canGrow()) continue;
            const double room = a.maximum - a.size;
            if (room <= unit * c.grow) {
                free -= room;
                a.size = a.maximum;
                capped = true;
            }
        }
        if (!capped) {
            for (Word i = n.first; i != None; i = nodes[i].next) {
                auto& c = nodes[i];
                auto& a = c.axis[d];
                if (!c.absolute && a.canGrow()) a.size += unit * c.grow;
            }
            return 0;
        }
    }
    return free;
}

double offset(float alignment, double spare) {
    if (alignment == 1) return spare * .5;
    if (alignment == 2) return spare;
    return 0;
}

void arrange(Node& n, Word d) {
    const Axis& parent = n.axis[d];
    const double inner = parent.inner();
    const bool flow = n.flowsAlong(d);
    double cursor = parent.position + parent.before;
    double gap = n.gap;
    if (flow) {
        Word count = 0;
        double free = inner;
        for (Word i = n.first; i != None; i = nodes[i].next) {
            const Node& child = nodes[i];
            if (child.absolute) continue;
            free -= child.axis[d].size + (count ? gap : 0);
            ++count;
        }
        if (free < 0 && d == 0 && n.wraps) free = shrinkText(n, free);
        free = distribute(n, d, free);
        cursor += offset(n.justify, free);
        if (n.justify == 3 && count > 1 && free > 0) gap += free / (count-1);
    }
    for (Word i = n.first; i != None; i = nodes[i].next) {
        const Node& child = nodes[i];
        Axis& a = nodes[i].axis[d];
        if (child.absolute) {
            a.position = parent.position + a.offset;
        } else if (flow) {
            a.position = cursor;
            cursor += a.size + gap;
        } else {
            const bool verticalStack = n.kind == Stack && d == 1;
            if (!verticalStack && n.align == 3 && a.requested == -1) a.size = a.clamp(inner);
            if (d == 0 && child.wraps && a.requested < 0 && a.size > inner) a.size = a.clamp(inner);
            a.position = cursor + offset(verticalStack ? n.justify : n.align, inner - a.size);
        }
    }
}
} // namespace

uint8_t* pui_input() { return input; }
uint8_t* pui_output() { return output; }

int pui_layout(Word length) {
    if (length < Header || length > sizeof(input) || u32(input) != 0x31495550u) return FrameError;
    const Word count = u32(input+4);
    if (count > MaxNodes) return CapacityError;
    if (!count || length != Header + count * Stride) return FrameError;
    const float width = f32(input+8), height = f32(input+12);
    if (!valid(width) || !valid(height)) return StyleError;
    for (auto& id : ids) id = 0;
    for (Word i = 0; i < count; ++i) {
        const int error = decode(i);
        if (error) return error;
    }
    // Reverse traversal builds ordered child chains. Parent-first wire order
    // then gives a nonrecursive top-down placement pass with final sizes.
    for (Word end = count; end > 1; --end) {
        Node& node = nodes[end-1];
        measure(node);
        Node& parent = nodes[node.parent];
        if (node.wraps && !node.absolute && node.axis[0].requested < 0) parent.wraps = true;
        node.next = parent.first;
        parent.first = end-1;
    }
    nodes[0].axis[0].position = nodes[0].axis[1].position = 0;
    nodes[0].axis[0].size = width;
    nodes[0].axis[1].size = height;
    for (Word i = 0; i < count; ++i) {
        auto& node = nodes[i];
        if (node.first != None) {
            arrange(node, 0);
            arrange(node, 1);
        }
        Byte* out = output + i * 16;
        write(out, node.axis[0].position);
        write(out+4, node.axis[1].position);
        write(out+8, node.axis[0].size);
        write(out+12, node.axis[1].size);
    }
    return 0;
}
