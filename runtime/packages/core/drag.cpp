#define PDG_BUILD
#include "drag.h"

namespace {
using Byte = unsigned char;
using Word = uint32_t;
static_assert(sizeof(float) == 4);
constexpr Word MaxEdges = 4096, Header = 52, EdgeBytes = 28, CurveBytes = 96;
constexpr int BadFrame = 1, Invalid = 2, Inactive = 3, Capacity = 4;
alignas(4) Byte input[Header + MaxEdges * EdgeBytes];
alignas(4) Byte output[8 + MaxEdges * CurveBytes];

Word u32(const Byte* p) {
    return Word(p[0]) | (Word(p[1]) << 8) | (Word(p[2]) << 16) | (Word(p[3]) << 24);
}
template <typename To, typename From> To bits(From value) {
    static_assert(sizeof(To) == sizeof(From));
    To converted;
    const auto* src = reinterpret_cast<const Byte*>(&value);
    auto* dst = reinterpret_cast<Byte*>(&converted);
    for (Word i = 0; i < sizeof(To); ++i) dst[i] = src[i];
    return converted;
}
float f32(const Byte* p) { return bits<float>(u32(p)); }
void write(Byte* p, double value) {
    const Word raw = bits<Word>(float(value));
    for (Word i = 0; i < 4; ++i) p[i] = Byte(raw >> (8 * i));
}
bool valid(float n) { return n >= -1000000.f && n <= 1000000.f; }
bool direction(Word n) { return n == 1 || n == 0xffffffffu; }
double magnitude(double x) { return x < 0 ? -x : x; }
double clamp(double value, double lo, double hi) {
    if (value < lo) value = lo;
    return value > hi ? hi : value;
}

struct Axis {
    float origin, lower, upper, pointer;
    bool read(const Byte* p, Word offset) {
        origin = f32(p+20+offset);
        lower = f32(p+28+offset*2);
        upper = f32(p+32+offset*2);
        pointer = f32(p+44+offset);
        return valid(origin) && valid(lower) && valid(upper) && valid(pointer) &&
               lower <= origin && origin <= upper;
    }
    double delta(double now) const {
        // Clamp against the original pointer and box, never the previous
        // result. Returning from outside the board immediately reverses.
        return clamp(now - pointer, double(lower) - origin, double(upper) - origin);
    }
};
struct Edge {
    float x0, y0, x1, y1;
    int departure, arrival;
    bool movingStart;
    bool read(const Byte* p) {
        x0 = f32(p); y0 = f32(p+4); x1 = f32(p+8); y1 = f32(p+12);
        const Word out = u32(p+16), in = u32(p+20), moving = u32(p+24);
        if (!valid(x0) || !valid(y0) || !valid(x1) || !valid(y1) ||
            !direction(out) || !direction(in) || moving > 1) return false;
        departure = out == 1 ? 1 : -1;
        arrival = in == 1 ? 1 : -1;
        movingStart = moving != 0;
        return true;
    }
};
struct Gesture {
    bool active, vertical;
    Word count;
    float span, half;
    Axis x, y;
    Edge edges[MaxEdges];
};
Gesture drag;

// Work in flow coordinates (u along the flow, v perpendicular to it).
// Output shifts back to physical x/y. The host formats path text if needed.
void route(const Edge& edge, double dx, double dy, Byte* result) {
    const double sx = edge.x0 + (edge.movingStart ? dx : 0);
    const double sy = edge.y0 + (edge.movingStart ? dy : 0);
    const double ex = edge.x1 + (edge.movingStart ? 0 : dx);
    const double ey = edge.y1 + (edge.movingStart ? 0 : dy);
    const int out = edge.departure, in = edge.arrival;
    const double x0 = (drag.vertical ? sy : sx) + out * 6;
    const double x1 = (drag.vertical ? ey : ex) - in * 10;
    const double b = drag.vertical ? sx : sy, d = drag.vertical ? ex : ey;
    const bool detour = (x1 - x0) * out < 14 && in == out;
    write(result, detour ? 1 : 0);
    write(result+4, 0);
    Byte* cursor = result + 8;
    const auto point = [&](double u, double v) {
        write(cursor, drag.vertical ? v : u);
        write(cursor+4, drag.vertical ? u : v);
        cursor += 8;
    };
    point(x0, b);
    if (detour) {
        const bool between = magnitude(d-b) > 2.0 * drag.half + 30;
        const double mid = between ? (d+b)*.5 : (b < d ? b : d) - drag.half - 16;
        const double first = clamp(x0 + out*28, 6, double(drag.span)-6);
        const double last = clamp(x1 - in*28, 6, double(drag.span)-6);
        point(first, b); point(first, mid); point(x0, mid);
        point(x1, mid);
        point(last, mid); point(last, d); point(x1, d);
    } else {
        const double arm = clamp(magnitude(x1-x0)*.48, 26, 170);
        const double lateral = magnitude(b-d)*.4;
        const double handle = out != in && lateral > arm ? lateral : arm;
        point(clamp(x0 + out*handle, 5, double(drag.span)-5), b);
        point(clamp(x1 - in*handle, 5, double(drag.span)-5), d);
        point(x1, d);
    }
    point(x1 - in*7, d-5); point(x1, d); point(x1 - in*7, d+5);
    // A direct route may replace a longer detour in the same output slot.
    while (cursor < result + CurveBytes) *cursor++ = 0;
}
} // namespace

unsigned char* pdg_input() { return input; }
unsigned char* pdg_output() { return output; }

void pdg_end() {
    if (!drag.active) return;
    drag.active = false;
    for (Word i = 0; i < 8 + drag.count * CurveBytes; ++i) output[i] = 0;
    drag.count = 0;
}

int pdg_begin(Word length) {
    pdg_end();
    if (length < Header || length > sizeof(input) || u32(input) != 0x31474450u) return BadFrame;
    const Word count = u32(input+4), vertical = u32(input+8);
    if (count > MaxEdges) return Capacity;
    if (length != Header + count * EdgeBytes) return BadFrame;
    drag.span = f32(input+12);
    drag.half = f32(input+16);
    if (vertical > 1 || !valid(drag.span) || drag.span <= 0 ||
        !valid(drag.half) || drag.half < 0 ||
        !drag.x.read(input, 0) || !drag.y.read(input, 4)) return Invalid;
    for (Word i = 0; i < count; ++i) {
        if (!drag.edges[i].read(input + Header + i * EdgeBytes)) return Invalid;
    }
    drag.vertical = vertical != 0;
    drag.count = count;
    drag.active = true;
    return 0;
}

int pdg_move(float pointerX, float pointerY) {
    if (!drag.active) return Inactive;
    if (!valid(pointerX) || !valid(pointerY)) {
        pdg_end();
        return Invalid;
    }
    const double dx = drag.x.delta(pointerX), dy = drag.y.delta(pointerY);
    write(output, dx);
    write(output+4, dy);
    for (Word i = 0; i < drag.count; ++i) {
        route(drag.edges[i], dx, dy, output + 8 + i * CurveBytes);
    }
    return 0;
}
