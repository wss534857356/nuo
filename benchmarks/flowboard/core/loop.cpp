// Test-only ABI. Compile as a separate translation unit, without LTO, so the
// compiler cannot hoist the real layouts, submissions, or hit tests.
#include "layout.h"
#include "scene.h"
#ifdef _WIN32
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C"
#endif
using U = uint32_t;
static float points[2 * 4096];
static U ids[4096];
API float* probe_points() { return points; }
API U* probe_ids() { return ids; }
API int probe_hits(U slot, U revision, U n, U repeat) {
    if (n > 4096) return -1;
    for (U r=0; r<repeat; ++r)
        for (U i=0; i<n; ++i)
            ids[i] = rsc_hit(slot, revision, points[2*i], points[2*i+1]);
    return 0;
}
API int probe_layout(U bytes, U repeat) {
    for (U r=0; r<repeat; ++r)
        if (pui_layout(bytes)) return -1;
    return 0;
}
API int probe_commit(U slot, U bytes, U revision, U repeat) {
    auto* p = rsc_input(slot);
    if (!p) return -1;
    for (U r=0; r<repeat; ++r) {
        ++revision;
        for (U i=0; i<4; ++i) p[20+i] = uint8_t(revision >> (i*8));
        if (rsc_stage(slot, bytes, 1) || rsc_activate(slot, revision)) return -1;
    }
    return 0;
}
