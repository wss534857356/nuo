#pragma once
#include <stdint.h>

#if defined(_WIN32) && defined(PUI_BUILD)
#define PUI_API __declspec(dllexport)
#else
#define PUI_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

// One serialized caller per module. These buffers are independent of RSC2.
// Write 16 + 88 * count bytes to input, then read 16 * count bytes of global
// x/y/w/h in input order after a successful layout. All fields little-endian.
PUI_API uint8_t* pui_input(void);  // 360464 bytes, up to 4096 nodes
PUI_API uint8_t* pui_output(void); // 65536 bytes
// 0 ok, 1 malformed frame, 2 invalid geometry/style, 3 invalid tree, 4 limit.
// A rejected request leaves the previous output untouched.
PUI_API int pui_layout(uint32_t length);

#ifdef __cplusplus
}
#endif
