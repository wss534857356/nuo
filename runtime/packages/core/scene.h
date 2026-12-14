#pragma once
#include <stdint.h>

#if defined(_WIN32) && defined(RSC_BUILD)
#define RSC_API __declspec(dllexport)
#else
#define RSC_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

// A module instance is serialized by the host. Handles are local to that
// instance, not wire IDs. The UI host owns labels, events, and drawing.
RSC_API uint32_t rsc_version(void);
// Bits 1, 2, 4 and 8: snapshots, ordered notifications, press, mutations.
RSC_API uint32_t rsc_capabilities(void);
RSC_API uint32_t rsc_create(uint32_t session, uint32_t view);
RSC_API void rsc_destroy(uint32_t slot);

// Borrow 131072 bytes until destroy. Write one complete RSC2 Replace (1) or
// Mutation (6) frame before calling stage. Mutations target the active
// revision only. Once stage returns the scratch buffer may be reused.
RSC_API unsigned char* rsc_input(uint32_t slot);
// 0 staged, 1 invalid content, 2 stale revision, 3 capacity/busy,
// -1 framing error (close channel), -2 stale slot/session/view (ignore).
RSC_API int rsc_stage(uint32_t slot, uint32_t length, uint32_t semantics_ok);
// 0 transitioned, 2 revision is not pending, -2 stale slot.
RSC_API int rsc_activate(uint32_t slot, uint32_t revision);
RSC_API int rsc_abort(uint32_t slot, uint32_t revision);
// Scene coordinates, not screen pixels. Returns zero on miss or stale input.
RSC_API uint32_t rsc_hit(uint32_t slot, uint32_t revision, float x, float y);

#ifdef __cplusplus
}
#endif
