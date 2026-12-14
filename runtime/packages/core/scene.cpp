#define RSC_BUILD
#include "scene.h"

namespace {
using Byte = unsigned char;
using Word = uint32_t;
static_assert(sizeof(float) == 4 && sizeof(Word) == 4);

constexpr Word MaxSlots = 8;
constexpr Word MaxBytes = 131072;
constexpr Word MaxRects = 4096;
constexpr Word MaxIds = 16384;
constexpr Word Header = 24;
constexpr Word PayloadPrefix = 20;
constexpr Word Record = 28;
constexpr Word Replace = 1;
constexpr int BadFrame = -1, Gone = -2, Invalid = 1, Old = 2, Full = 3;

// No native struct overlays on wire data. Decoding is little-endian even
// on targets where a pointer to a frame need not be naturally aligned.
Word u32(const Byte* p) {
    return Word(p[0]) | (Word(p[1]) << 8) | (Word(p[2]) << 16) | (Word(p[3]) << 24);
}
float f32(const Byte* p) {
    const Word bits = u32(p);
    float value;
    auto* out = reinterpret_cast<Byte*>(&value);
    const auto* in = reinterpret_cast<const Byte*>(&bits);
    for (Word i = 0; i < 4; ++i) out[i] = in[i];
    return value;
}

struct Box {
    float x, y, width, height;
    bool read(const Byte* p) {
        x = f32(p); y = f32(p+4); width = f32(p+8); height = f32(p+12);
        // Ordered comparisons also reject NaN and infinities.
        constexpr float limit = 1000000.f;
        return x >= -limit && x <= limit && y >= -limit && y <= limit &&
               width > 0 && width <= limit && height > 0 && height <= limit;
    }
    bool contains(float px, float py) const {
        return px >= x && py >= y &&
               double(px) - x < width && double(py) - y < height;
    }
};
struct Rect { Word id; Box bounds; };
struct Scene { Word revision, count; Box viewport; Rect rects[MaxRects]; };

// A retained ID records the last *activated* revision in which it existed.
// Staging and aborting never retire an ID or reserve one in this history.
struct Entry { Word id, revision; };

// Both hash tables stay at most half full, so an empty bucket always exists.
template <Word N> struct Index {
    static_assert((N & (N-1)) == 0);
    Entry entries[N];
    void clear() {
        for (auto& item : entries) item.id = 0;
    }
    Entry& find(Word id) {
        Word h = id;
        h ^= h >> 16;
        h *= 0x7feb352du;
        h ^= h >> 15;
        h *= 0x846ca68bu;
        h ^= h >> 16;
        Word i = h & (N-1);
        while (entries[i].id && entries[i].id != id) i = (i+1) & (N-1);
        return entries[i];
    }
};

struct View {
    Word handle, session, view, newest, active, unique;
    Scene scenes[2];
    Index<MaxIds * 2> history;
    Index<MaxRects * 2> batch;
    Byte input[MaxBytes];
    Scene& current() { return scenes[active]; }
    // A zero revision marks the spare scene as available.
    Scene& pending() { return scenes[active ^ 1]; }
};

View pool[MaxSlots];
Word nextHandle = 1;

View* lookup(Word slot) {
    if (slot) for (auto& v : pool) if (v.handle == slot) return &v;
    return nullptr;
}
}  // namespace

uint32_t rsc_version() { return 2; }
uint32_t rsc_capabilities() { return 7; }

uint32_t rsc_create(Word session, Word view) {
    if (!session || !view || !nextHandle) return 0;
    View* free = nullptr;
    for (auto& v : pool) {
        if (!v.handle) free = &v;
        else if (v.session == session && v.view == view) return 0;
    }
    if (!free) return 0;
    free->session = session;
    free->view = view;
    free->newest = free->active = free->unique = 0;
    free->current().revision = free->pending().revision = 0;
    free->history.clear();
    for (auto& byte : free->input) byte = 0;
    // Do not recycle a handle into an unrelated view (even on wraparound).
    free->handle = nextHandle++;
    return free->handle;
}

void rsc_destroy(Word slot) {
    if (auto* v = lookup(slot)) v->handle = 0;
}

unsigned char* rsc_input(Word slot) {
    auto* v = lookup(slot);
    return v ? v->input : nullptr;
}

int rsc_stage(Word slot, Word length, Word semantics_ok) {
    auto* v = lookup(slot);
    if (!v) return Gone;
    if (length < Header || length > MaxBytes) return BadFrame;
    const auto* p = v->input;
    // kind and reserved share the 32-bit word at byte 4. Only Replace is
    // valid in this direction and all reserved bits must be clear.
    if (u32(p) != 0x32435352u || u32(p+4) != Replace ||
        u32(p+8) != length - Header) return BadFrame;
    const Word session = u32(p+12), view = u32(p+16), revision = u32(p+20);
    if (!session || !view || !revision) return BadFrame;
    if (session != v->session || view != v->view) return Gone;
    if (revision <= v->newest) return Old;
    v->newest = revision; // Every identifiable attempt consumes its revision.

    Scene& candidate = v->pending();
    if (candidate.revision) return Full;
    if (semantics_ok != 1 || length < Header + PayloadPrefix) return Invalid;
    const Word count = u32(p+Header+16);
    // Check the count without multiplying untrusted 32-bit fields.
    const Word bytes = length - Header - PayloadPrefix;
    if (bytes % Record || count != bytes / Record) return Invalid;
    if (count > MaxRects) return Full;
    if (!candidate.viewport.read(p+Header)) return Invalid;
    v->batch.clear();
    Word unique = v->unique;
    p += Header + PayloadPrefix;
    for (Word i = 0; i < count; ++i, p += Record) {
        auto& rect = candidate.rects[i];
        rect.id = u32(p);
        if (!rect.id || !rect.bounds.read(p+4) || u32(p+24) > 1) return Invalid;
        auto& mark = v->batch.find(rect.id);
        if (mark.id) return Invalid;
        mark.id = rect.id;
        const auto& entry = v->history.find(rect.id);
        if (entry.id) {
            if (entry.revision != v->current().revision) return Invalid;
        } else if (++unique > MaxIds) return Full;
    }
    candidate.count = count;
    candidate.revision = revision;
    return 0;
}

int rsc_activate(Word slot, Word revision) {
    auto* v = lookup(slot);
    if (!v) return Gone;
    const auto& candidate = v->pending();
    if (!revision || candidate.revision != revision) return Old;
    for (Word i = 0; i < candidate.count; ++i) {
        const Word id = candidate.rects[i].id;
        auto& entry = v->history.find(id);
        if (!entry.id) ++v->unique;
        entry = {id, revision};
    }
    v->active ^= 1;
    v->pending().revision = 0;
    return 0;
}

int rsc_abort(Word slot, Word revision) {
    auto* v = lookup(slot);
    if (!v) return Gone;
    if (!revision || v->pending().revision != revision) return Old;
    v->pending().revision = 0;
    return 0;
}

uint32_t rsc_hit(Word slot, Word revision, float x, float y) {
    auto* v = lookup(slot);
    if (!v || !revision) return 0;
    const auto& scene = v->current();
    if (revision != scene.revision || !scene.viewport.contains(x, y)) return 0;
    for (Word end = scene.count; end; --end) {
        const auto& rect = scene.rects[end-1];
        if (rect.bounds.contains(x, y)) return rect.id;
    }
    return 0;
}
