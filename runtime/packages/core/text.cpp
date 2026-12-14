#define PTX_BUILD
#include "text.h"

namespace {
using Byte = unsigned char;
using Word = uint32_t;
constexpr Word MaxGlyphs = 16384, Header = 32, TokenBytes = 8;
constexpr Word OutputHeader = 16, LineBytes = 24;
constexpr int BadFrame = 1, Invalid = 2, Capacity = 4;
enum TokenFlag : Word { Soft = 1, Space = 2, Hard = 4, Forbidden = 8, Gap = 16 };
enum Options : Word { Ellipsis = 1, Wrap = 2 };
enum Alignment : Word { Left, Center, Right, Justify };
alignas(4) Byte input[Header + MaxGlyphs * TokenBytes];
alignas(4) Byte output[OutputHeader + (MaxGlyphs + 1) * LineBytes];

Word u32(const Byte* p) {
    return Word(p[0]) | (Word(p[1]) << 8) | (Word(p[2]) << 16) | (Word(p[3]) << 24);
}
void writeWord(Byte* p, Word n) {
    for (Word i = 0; i < 4; ++i) p[i] = Byte(n >> (8*i));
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
void writeFloat(Byte* p, double value) { writeWord(p, bits<Word>(float(value))); }
bool valid(float n) { return n >= 0 && n <= 1000000.f; }

// Small differences in font metrics should not move a word onto another line.
// The tolerance is fixed in logical units and never grows with the viewport.
bool fits(double advance, double available) {
    return advance <= available + (available > 0 ? 1.0 / 64 : 0);
}

struct Token { float advance; Word flags; };
Token tokens[MaxGlyphs];

// end excludes trailing spaces. Gaps count only boundaries strictly inside
// the visible range; the last grapheme never receives extra justification.
struct Cut { Word end, gaps; double width; };
struct Fits { Cut last, legal, preferred; };

Fits fit(Word start, Word end, double limit) {
    const Cut empty{start, 0, 0};
    Fits cuts{empty, empty, empty};
    double width = 0;
    Word gaps = 0;
    for (Word i = start; i < end; ++i) {
        const auto& t = tokens[i];
        width += t.advance;
        // A word that fits exactly may still break at a following space,
        // even if the space itself does not fit and will not be displayed.
        if (!(t.flags & Space)) {
            if (!fits(width, limit)) break;
            cuts.last = {i+1, gaps, width};
        }
        if (!(t.flags & Forbidden)) {
            cuts.legal = cuts.last;
            if (t.flags & (Space | Soft)) cuts.preferred = cuts.last;
        }
        if (t.flags & Gap) ++gaps;
    }
    return cuts;
}

struct Paragraph {
    Word count, maxLines, flags, align;
    double width, height, ellipsis;
    Word lines = 0;
    double widest = 0;
    bool truncated = false;

    void emit(Word start, Cut cut, bool soft, bool append) {
        const double natural = cut.width + (append ? ellipsis : 0);
        const double room = width > natural ? width - natural : 0;
        const double x = align == Center ? room * .5 : align == Right ? room : 0;
        const double extra = align == Justify && soft && cut.gaps ? room / cut.gaps : 0;
        const double extent = extra > 0 || natural > width ? width : natural;
        if (extent > widest) widest = extent;
        if (!fits(natural, width)) truncated = true;
        Byte* p = output + OutputHeader + lines * LineBytes;
        writeWord(p, start);
        writeWord(p+4, cut.end);
        writeFloat(p+8, natural);
        writeFloat(p+12, x);
        writeFloat(p+16, extra);
        writeWord(p+20, append ? 1 : 0);
        ++lines;
    }

    void layout() {
        // A hard break always starts another line, even at end of input.
        Word paragraphStart = 0;
        for (;;) {
            Word hard = paragraphStart;
            while (hard < count && !(tokens[hard].flags & Hard)) ++hard;
            Word end = hard;
            while (end > paragraphStart && (tokens[end-1].flags & Space)) --end;
            Word start = paragraphStart;
            do {
                while (start < end && (tokens[start].flags & Space)) ++start;
                const Fits cuts = fit(start, end, width);
                const bool overflow = cuts.last.end < end;
                const bool lastSlot = maxLines && lines+1 == maxLines;
                if (overflow && (flags & Wrap) && !lastSlot) {
                    Cut cut = cuts.preferred.end > start ? cuts.preferred : cuts.legal;
                    if (cut.end == start) cut = cuts.last;
                    // An oversized grapheme is indivisible. Keep it for
                    // clipping by the host and always make forward progress.
                    if (cut.end == start) cut = {start+1, 0, tokens[start].advance};
                    emit(start, cut, cut.end < end, false);
                    start = cut.end;
                    continue;
                }

                Cut cut = cuts.last;
                bool append = false;
                if (overflow || (lastSlot && hard < count)) {
                    truncated = true;
                    if ((flags & Ellipsis) && ellipsis > 0 && ellipsis <= width) {
                        const Fits shorter = fit(start, end, width - ellipsis);
                        cut = shorter.legal.end > start ? shorter.legal : shorter.last;
                        append = true;
                    } else if (overflow && cut.end == start && (flags & Wrap)) {
                        cut = {start+1, 0, tokens[start].advance};
                    }
                }
                emit(start, cut, false, append);
                if (lastSlot) return;
                break;
            } while (start < end);
            if (hard == count) return;
            paragraphStart = hard + 1;
        }
    }
};
} // namespace

unsigned char* ptx_input() { return input; }
unsigned char* ptx_output() { return output; }

int ptx_layout(Word length) {
    if (length > sizeof(input)) return Capacity;
    if (length < Header || u32(input) != 0x31585450u) return BadFrame;
    const Word count = u32(input+4);
    if (count > MaxGlyphs) return Capacity;
    if (length != Header + count * TokenBytes) return BadFrame;
    const float width = f32(input+8), height = f32(input+12), ellipsis = f32(input+20);
    const Word flags = u32(input+24), align = u32(input+28);
    if (!valid(width) || !valid(height) || height == 0 || !valid(ellipsis) ||
        flags > (Ellipsis | Wrap) || align > Justify) return Invalid;
    // Validate the entire packet before publishing even the first line.
    for (Word i = 0; i < count; ++i) {
        const Byte* p = input + Header + i * TokenBytes;
        const float advance = f32(p);
        const Word mask = u32(p+4);
        if (!valid(advance) || mask > (Soft | Space | Hard | Forbidden | Gap) ||
            ((mask & Hard) && advance != 0)) return Invalid;
        tokens[i] = {advance, mask};
    }
    Paragraph result{count, u32(input+16), flags, align, width, height, ellipsis};
    result.layout();
    writeWord(output, result.lines);
    writeFloat(output+4, result.lines * result.height);
    writeWord(output+8, result.truncated ? 1 : 0);
    writeFloat(output+12, result.widest);
    return 0;
}
