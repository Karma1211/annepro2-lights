#pragma once
#ifdef AP2_ONBOARD
// Room in the keyboard's storage for the light setup (SETUP_SIZE in lights_data.h).
#    define EECONFIG_USER_DATA_SIZE 146
#else
// The calm default light of the C15.
#    define ENABLE_RGB_MATRIX_STARLIGHT_SMOOTH
#endif
