// One scene, one serial caller. The wire format is little-endian uint32 words.
// No JS, OS, STL, or graphics dependencies.
using Word = unsigned int;
static_assert(sizeof(Word) == 4 && sizeof(int) == 4, "32 bit words required");
constexpr Word capacity = 32;
constexpr Word maxWords = 3 + 5 * capacity;
static Word scene[capacity * 5], used, revision;

#if defined(__wasm__)
static Word inbox[maxWords];
extern "C" Word* input() { return inbox; }
#endif

#if defined(_WIN32) && !defined(WORKER)
#define API __declspec(dllexport)
#else
#define API
#endif

// Returns -1 for invalid messages, -2 for a stale revision, 0 for ACK or
// a miss, and a positive id for a hit. Never retain the caller's buffer.
extern "C" API int dispatch(const Word* p, Word n) {
    if (!p || n < 3 || n > maxWords || p[0] != 1) return -1;
    if (p[1] == 1) {  // Replace(revision, [id, x, y, width, height]...)
        if ((n - 3) % 5) return -1;
        if (p[2] <= revision) return -2;
        for (Word i = 3; i < n; i += 5) {
            if (!p[i] || p[i] > 0x7fffffffu || !p[i+3] || !p[i+4]) return -1;
            for (Word j = 3; j < i; j += 5) if (p[j] == p[i]) return -1;
        }
        // Publish only after validating the complete snapshot.
        for (Word i = 3; i < n; ++i) scene[i-3] = p[i];
        used = n - 3;
        revision = p[2];
        return 0;
    }
    if (p[1] == 2 && n == 5) {  // Hit(revision, x, y), front to back
        if (!revision || p[2] != revision) return -2;
        for (Word end = used; end; end -= 5) {
            const Word* r = scene + end - 5;
            if (p[3] >= r[1] && p[3] - r[1] < r[3] &&
                p[4] >= r[2] && p[4] - r[2] < r[4]) return int(r[0]);
        }
        return 0;
    }
    return -1;
}

#ifdef WORKER
#include <stdio.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
int main() {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    Word n, data[maxWords];
    while (fread(&n, 1, sizeof(n), stdin) == sizeof(n)) {
        if (n > maxWords || fread(data, sizeof(Word), n, stdin) != n) return 2;
        const int reply = dispatch(data, n);
        if (fwrite(&reply, sizeof(reply), 1, stdout) != 1 || fflush(stdout)) return 3;
    }
    return ferror(stdin) ? 4 : 0;
}
#endif
