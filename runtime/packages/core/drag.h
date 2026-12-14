#pragma once
#include <stdint.h>

#if defined(_WIN32) && defined(PDG_BUILD)
#define PDG_API __declspec(dllexport)
#else
#define PDG_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

// One live gesture per module. Calls must be serialized. Both buffers belong
// to the module and are independent of the PUI1 and RSC2 buffers.
PDG_API unsigned char* pdg_input(void);  // 52 + 4096 * 28 bytes
PDG_API unsigned char* pdg_output(void); //  8 + 4096 * 96 bytes
// 0 success, 1 malformed input, 2 bad value, 3 inactive, 4 capacity.
// A new begin, end, or any failure invalidates the previous drag.
PDG_API int pdg_begin(uint32_t length);
PDG_API int pdg_move(float pointerX, float pointerY);
PDG_API void pdg_end(void);

#ifdef __cplusplus
}
#endif
