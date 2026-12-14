// Numeric port of stepPreparedSimpleLineGeometry and the fast branch of
// walkPreparedLinesRaw in @chenglou/pretext 1.0.0, dist/line-break.js.
// Copyright (c) 2026 Pretext contributors. MIT, see LICENSE.pretext.
#include <stdint.h>

#ifdef _WIN32
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C"
#endif

namespace {
using Byte = unsigned char;
using U = uint32_t;
constexpr U MaxSegments = 16384, MaxAdvances = 65536;
constexpr U Header = 24, Segment = 48, Advance = 16, Line = 24;
constexpr U Slots = 128, ArenaBytes = 8 * 1024 * 1024;
constexpr U Text = 0, Space = 1, ZWSP = 2;
static_assert(sizeof(double) == 8 && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__);

alignas(8) Byte input[Header + Segment * MaxSegments + Advance * MaxAdvances];
alignas(8) Byte output[Line * (MaxSegments + MaxAdvances)];
alignas(8) Byte arena[ArenaBytes];
struct Slot { U id, offset, length; };
Slot slots[Slots];
U nextId = 1, tail = 0;

template<class T> T read(const Byte* p) {
    T value;
    __builtin_memcpy(&value, p, sizeof(T));
    return value;
}
template<class T> void write(Byte* p, T value) {
    __builtin_memcpy(p, &value, sizeof(T));
}
U word(const Byte* p) { return read<U>(p); }
double number(const Byte* p) { return read<double>(p); }
Slot& slot(U id) { return slots[(id - 1) % Slots]; }

bool valid(U length) {
    if (length < Header || length > sizeof(input) || word(input) != 0x31425450) return false;
    const U n = word(input+4), g = word(input+8);
    if (n > MaxSegments || g > MaxAdvances || word(input+12) > 1 ||
        length != Header + n * Segment + g * Advance ||
        !__builtin_isfinite(number(input+16)) || number(input+16) < 0) return false;
    U offset = 0;
    const Byte* p = input + Header;
    for (U i = 0; i < n; ++i, p += Segment) {
        const U kind = word(p), count = word(p+8);
        if (kind > ZWSP || (kind != Text && count) || word(p+4) != offset ||
            count > g-offset || word(p+12)) return false;
        offset += count;
        for (U j = 16; j < Segment; j += 8) if (!__builtin_isfinite(number(p+j))) return false;
    }
    if (offset != g) return false;
    for (U i = 0; i < g; ++i, p += Advance)
        if (!__builtin_isfinite(number(p)) || !__builtin_isfinite(number(p+8))) return false;
    return true;
}

struct Cursor { U segment, grapheme; };
struct Prepared {
    const Byte* segments;
    const Byte* advances;
    U count;
    bool hasOverflowTrims;
    double limit;

    const Byte* at(U index) const { return segments + index * Segment; }
    double step(Cursor& c) const {
        const Byte* first = at(c.segment);
        const U size = word(first+8);
        const double start = number(first+16) + number(first+24);
        const double retryTrim = number(first+40);
        const double trim = hasOverflowTrims && start - retryTrim <= limit
            ? retryTrim : number(first+32);
        double width, trimmed = 0;
        if (c.grapheme || (start - trim > limit && size)) {
            // Consume at least one whole grapheme, even when none fits.
            const Byte* a = advances + word(first+4) * Advance;
            const Byte* p = a + c.grapheme * Advance;
            width = number(p) + number(p+8);
            for (U j = c.grapheme + 1; j < size; ++j) {
                const double next = number(a + j * Advance);
                if (width + next > limit) {
                    c.grapheme = j;
                    return width;
                }
                width += next;
            }
        } else {
            width = start;
            if (start > limit) trimmed = trim;
        }
        for (U i = c.segment + 1; i < count; ++i) {
            const Byte* s = at(i);
            const double w = number(s+16), endTrim = number(s+32);
            if (width + w - endTrim > limit) {
                const bool hangs = word(s) != Text;
                c = {i + U(hangs), 0};
                const Byte* previous = s - Segment;
                return !hangs && word(previous) != Text
                    ? width - number(previous+16) : width - trimmed;
            }
            width += w;
            trimmed = width > limit ? endTrim : 0;
        }
        c = {count, 0};
        return width - trimmed;
    }
};
} // namespace

API Byte* pt_input() { return input; }
API Byte* pt_output() { return output; }
API void pt_release(U handle) {
    if (handle && slot(handle).id == handle) slot(handle).id = 0;
}
API void pt_reset() {
    for (auto& s : slots) s.id = 0;
    tail = 0; // IDs remain monotonic: stale closures cannot adopt a new owner.
}
API U pt_prepare(U length) {
    if (!nextId || !valid(length)) return 0;
    if (tail + length > ArenaBytes) tail = 0;
    const U end = tail + length;
    for (auto& s : slots) {
        if (s.id && s.offset < end && tail < s.offset + s.length) s.id = 0;
    }
    for (U i = 0; i < length; ++i) arena[tail+i] = input[i];
    const U handle = nextId++;
    slot(handle) = {handle, tail, length};
    tail = end;
    return handle;
}
API int pt_walk(U handle, double maxWidth) {
    const Slot& source = slot(handle);
    if (!handle || source.id != handle) return -1;
    const Byte* p = arena + source.offset;
    const U n = word(p+4), bound = n + word(p+8);
    // Pretext normalizes NaN to unbounded and clamps negative widths to 0.
    const double width = __builtin_isnan(maxWidth) ? __builtin_huge_val() : maxWidth;
    const Prepared text{p+Header, p+Header+n*Segment, n, word(p+12) != 0,
                        (width > 0 ? width : 0) + number(p+16)};
    Cursor cursor{0, 0};
    U lines = 0;
    while (cursor.segment < n) {
        const bool first = cursor.segment == 0;
        while (cursor.segment < n) {
            const U kind = word(text.at(cursor.segment));
            if (kind != Space && (kind != ZWSP || first)) break;
            ++cursor.segment;
        }
        if (cursor.segment == n) break;
        if (lines >= bound) return -2;
        const Cursor start = cursor;
        const double w = text.step(cursor);
        Byte* dest = output + lines * Line;
        write(dest, w > 0 ? w : 0.0);
        write(dest+8, start.segment);
        write(dest+12, start.grapheme);
        write(dest+16, cursor.segment);
        write(dest+20, cursor.grapheme);
        ++lines;
    }
    return int(lines);
}
