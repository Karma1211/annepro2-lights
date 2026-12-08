#pragma once
// A whole light frame is 5 rows x 62 bytes. With the default 128-byte buffer, sending one made the
// keyboard wait on the light chip for up to 16 ms, 30 times a second, and key scanning waited with it.
// The C15 does not have the memory for this (and has no live mode).
#ifdef AP2_BATTERY
#    define SERIAL_BUFFERS_SIZE 512
#endif
#include_next <halconf.h>
