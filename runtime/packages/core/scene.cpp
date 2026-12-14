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
constexpr Word Replace = 1, Mutation = 6;
constexpr Word MutationPrefix = 16, PutBytes = 4 + Record;
static_assert(MaxRects <= MaxIds);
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
struct Rect {
    Word id;
    Box bounds;
    Word rgba, flags;
    bool read(const Byte* p) {
        id = u32(p);
        rgba = u32(p+20);
        flags = u32(p+24);
        return id && flags <= 1 && bounds.read(p+4);
    }
};
struct Scene {
    Word revision, count;
    Box viewport;
    Rect rects[MaxRects];
    // A permutation of storage slots. Active records occupy the prefix in
    // paint order, followed by unused slots available for the next insert.
    Word order[MaxRects];
};
struct Candidate {
    Word revision, count, removed, puts;
    bool replace, reorder;
    Box viewport;
    Rect changes[MaxRects];
    Word slots[MaxRects], indices[MaxRects], deleted[MaxRects], order[MaxRects];
};

// History maps IDs to slot + 1, with zero denoting a retired ID. The
// temporary duplicate check uses the attempt revision as its value, so a
// sparse update never needs to clear an entire table.
struct Entry { Word id, value; };

// Both hash tables stay at most half full, so an empty bucket always exists.
template <Word N> struct Index {
    static_assert((N & (N-1)) == 0);
    Entry entries[N];
    void clear() {
        for (auto& item : entries) item.id = 0;
    }
    Entry& find(Word id, Word generation = 0) {
        Word h = id;
        h ^= h >> 16;
        h *= 0x7feb352du;
        h ^= h >> 15;
        h *= 0x846ca68bu;
        h ^= h >> 16;
        Word i = h & (N-1);
        while (entries[i].id && entries[i].id != id &&
               (!generation || entries[i].value == generation)) i = (i+1) & (N-1);
        return entries[i];
    }
};

struct View {
    Word handle, session, view, newest, unique;
    Scene current;
    Candidate pending;
    Index<MaxIds * 2> history;
    Index<MaxRects * 2> batch;
    Word omitted[MaxRects];
    Byte input[MaxBytes];

    bool duplicate(Word id) {
        auto& mark = batch.find(id, newest);
        if (mark.id == id && mark.value == newest) return true;
        mark = {id, newest};
        return false;
    }
};

View pool[MaxSlots];
Word nextHandle = 1;

View* lookup(Word slot) {
    if (slot) for (auto& v : pool) if (v.handle == slot) return &v;
    return nullptr;
}

int stageReplace(View& v, const Byte* p, Word length) {
    if (length < PayloadPrefix) return Invalid;
    const Word count = u32(p+16), bytes = length - PayloadPrefix;
    if (bytes % Record || count != bytes / Record) return Invalid;
    if (count > MaxRects) return Full;
    auto& c = v.pending;
    if (!c.viewport.read(p)) return Invalid;
    Word unique = v.unique;
    p += PayloadPrefix;
    for (Word i = 0; i < count; ++i, p += Record) {
        auto& rect = c.changes[i];
        if (!rect.read(p) || v.duplicate(rect.id)) return Invalid;
        const auto& entry = v.history.find(rect.id);
        if (entry.id && !entry.value) return Invalid;
        if (!entry.id && ++unique > MaxIds) return Full;
        c.slots[i] = v.current.order[i];
    }
    c.replace = true;
    c.reorder = false;
    c.removed = 0;
    c.count = c.puts = count;
    return 0;
}

int stageMutation(View& v, const Byte* p, Word length) {
    if (length < MutationPrefix) return Invalid;
    const auto& live = v.current;
    if (!live.revision || u32(p) != live.revision) return Old;
    const Word count = u32(p+4), removed = u32(p+8), puts = u32(p+12);
    // Check all lengths before using counts for pointer arithmetic.
    const Word bytes = length - MutationPrefix;
    if (removed > bytes / 4) return Invalid;
    const Word tail = bytes - removed * 4;
    if (tail % PutBytes || puts != tail / PutBytes) return Invalid;
    if (count > MaxRects || removed > MaxRects || puts > MaxRects) return Full;
    if (removed > live.count || puts > count || count < live.count - removed) return Invalid;
    const Word inserts = count - (live.count - removed);
    if (inserts > puts) return Invalid;
    auto& c = v.pending;
    c.replace = false;
    c.reorder = removed || inserts;
    c.count = count;
    c.removed = removed;
    c.puts = puts;
    p += MutationPrefix;
    for (Word i = 0; i < removed; ++i, p += 4) {
        const Word id = u32(p);
        const auto& old = v.history.find(id);
        if (!id || !old.id || !old.value) return Invalid;
        const Word slot = old.value-1;
        if (v.omitted[slot] == v.newest) return Invalid;
        v.omitted[slot] = v.newest;
        c.deleted[i] = slot;
    }
    Word fresh = 0;
    for (Word i = 0; i < puts; ++i, p += PutBytes) {
        const Word index = u32(p);
        if (index >= count || (i && index <= c.indices[i-1])) return Invalid;
        c.indices[i] = index;
        auto& rect = c.changes[i];
        if (!rect.read(p+4) || v.duplicate(rect.id)) return Invalid;
        const auto& old = v.history.find(rect.id);
        if (old.id) {
            if (!old.value) return Invalid;
            const Word slot = old.value-1;
            if (v.omitted[slot] == v.newest) return Invalid;
            v.omitted[slot] = v.newest;
            c.slots[i] = slot;
            if (live.order[index] != slot) c.reorder = true;
        } else {
            if (fresh >= inserts) return Invalid;
            if (v.unique + fresh >= MaxIds) return Full;
            // Reuse storage, never retired logical IDs. The old slot still
            // holds its old bytes and remains hittable until activation.
            c.slots[i] = fresh < removed ? c.deleted[fresh] : live.order[live.count+fresh-removed];
            ++fresh;
        }
    }
    if (fresh != inserts) return Invalid;
    if (!c.reorder) return 0;

    // Only structural edits need a new order. Copy slot numbers, never the
    // untouched records. Gaps consume survivors in their previous order.
    Word cursor = 0, put = 0;
    for (Word i = 0; i < count; ++i) {
        if (put < puts && c.indices[put] == i) {
            c.order[i] = c.slots[put++];
        } else {
            while (cursor < live.count && v.omitted[live.order[cursor]] == v.newest) ++cursor;
            if (cursor == live.count) return Invalid;
            c.order[i] = live.order[cursor++];
        }
    }
    for (Word i = fresh; i < removed; ++i) c.order[count+i-fresh] = c.deleted[i];
    return 0;
}
}  // namespace

uint32_t rsc_version() { return 2; }
uint32_t rsc_capabilities() { return 15; }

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
    free->newest = free->unique = 0;
    free->current.revision = free->current.count = free->pending.revision = 0;
    free->history.clear();
    free->batch.clear();
    for (Word i = 0; i < MaxRects; ++i) {
        free->current.order[i] = i;
        free->omitted[i] = 0;
    }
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
    // The upper 16 bits of kind are reserved and must be clear.
    const Word kind = u32(p+4);
    if (u32(p) != 0x32435352u || (kind != Replace && kind != Mutation) ||
        u32(p+8) != length - Header) return BadFrame;
    const Word session = u32(p+12), view = u32(p+16), revision = u32(p+20);
    if (!session || !view || !revision) return BadFrame;
    if (session != v->session || view != v->view) return Gone;
    if (revision <= v->newest) return Old;
    v->newest = revision; // Every identifiable attempt consumes its revision.

    if (v->pending.revision) return Full;
    const int result = kind == Replace
        ? stageReplace(*v, p+Header, length-Header)
        : stageMutation(*v, p+Header, length-Header);
    if (result) return result;
    if (semantics_ok != 1) return Invalid;
    v->pending.revision = revision;
    return 0;
}

int rsc_activate(Word slot, Word revision) {
    auto* v = lookup(slot);
    if (!v) return Gone;
    auto& candidate = v->pending;
    if (!revision || candidate.revision != revision) return Old;
    Scene& live = v->current;
    // No fallible checks or callbacks after this point. Commit is serialized
    // by the host. Only touched records change; no-op commits advance stamps.
    if (candidate.replace) {
        for (Word i = 0; i < live.count; ++i)
            v->history.find(live.rects[live.order[i]].id).value = 0;
        live.viewport = candidate.viewport;
    } else {
        for (Word i = 0; i < candidate.removed; ++i)
            v->history.find(live.rects[candidate.deleted[i]].id).value = 0;
    }
    for (Word i = 0; i < candidate.puts; ++i) {
        const auto& rect = candidate.changes[i];
        const Word target = candidate.slots[i];
        live.rects[target] = rect;
        auto& entry = v->history.find(rect.id);
        if (!entry.id) ++v->unique;
        entry = {rect.id, target+1};
    }
    if (candidate.reorder) {
        const Word dirty = candidate.count > live.count ? candidate.count : live.count;
        for (Word i = 0; i < dirty; ++i) live.order[i] = candidate.order[i];
    }
    live.count = candidate.count;
    live.revision = revision;
    candidate.revision = 0;
    return 0;
}

int rsc_abort(Word slot, Word revision) {
    auto* v = lookup(slot);
    if (!v) return Gone;
    if (!revision || v->pending.revision != revision) return Old;
    v->pending.revision = 0;
    return 0;
}

uint32_t rsc_hit(Word slot, Word revision, float x, float y) {
    auto* v = lookup(slot);
    if (!v || !revision) return 0;
    const auto& scene = v->current;
    if (revision != scene.revision || !scene.viewport.contains(x, y)) return 0;
    for (Word end = scene.count; end; --end) {
        const auto& rect = scene.rects[scene.order[end-1]];
        if (rect.bounds.contains(x, y)) return rect.id;
    }
    return 0;
}
