# The C18 board runs the lights itself (lights.c) and takes colors from the light page over USB raw HID.
# QMK's own light effects are left out of it to make room. The C15 has half the memory: it keeps QMK's light.
ifeq ($(strip $(KEYBOARD)), annepro2/c18)
    RAW_ENABLE = yes
    RGB_MATRIX_ENABLE = no
    OPT_DEFS += -DAP2_BATTERY -DAP2_ONBOARD
    SRC += lights.c
    # QMK parks the whole keyboard while USB is suspended, and a pulled cable looks just like that: no lights and
    # no Bluetooth typing on battery. Off; keymap.c keeps the useful half (a key wakes a sleeping Mac).
    NO_USB_STARTUP_CHECK = yes
endif
# Not used by this keymap; leaving them out makes room for the light engine.
MOUSEKEY_ENABLE = no
SPACE_CADET_ENABLE = no
GRAVE_ESC_ENABLE = no
MAGIC_ENABLE = no
