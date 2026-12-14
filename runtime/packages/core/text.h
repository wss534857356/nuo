#pragma once
#include <stdint.h>

#if defined(_WIN32) && defined(PTX_BUILD)
#define PTX_API __declspec(dllexport)
#else
#define PTX_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

// One serialized call per paragraph. PTX1 carries premeasured graphemes,
// never UTF-8 bytes, font handles or callback addresses.
PTX_API unsigned char* ptx_input(void);  // 32 + 8 * 16384 bytes
PTX_API unsigned char* ptx_output(void); // 16 + 24 * 16385 bytes
// 0 success, 1 invalid frame, 2 invalid geometry/flags, 4 capacity.
// Failed calls leave the previous result intact.
PTX_API int ptx_layout(uint32_t length);

#ifdef __cplusplus
}
#endif
