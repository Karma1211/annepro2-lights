/* Runs the keyboard's light engine on the Mac so firmware/test/run.mjs can compare it with the page's code.
 * Reads commands on stdin, prints one line of 61 colors per frame. */
#include <stdio.h>
#include <stdlib.h>
#include "../tamer/lights.c"

static void show(void) {
    uint8_t out[NKEYS][3];
    lights_render(0, NKEYS, out);
    for (int i = 0; i < NKEYS; i++) printf("%02x%02x%02x", out[i][0], out[i][1], out[i][2]);
    printf("\n");
    fflush(stdout);
}
int main(void) {
    char cmd[32], hex[2 * SETUP_SIZE + 16];
    long a, b, c, d, e, f;
    lights_init(NULL);
    while (scanf("%31s", cmd) == 1) {
        if (!strcmp(cmd, "setup")) {
            uint8_t blob[SETUP_SIZE];
            if (scanf("%300s", hex) != 1) return 1;
            for (int j = 0; j < SETUP_SIZE; j++) { unsigned v; sscanf(hex + 2 * j, "%2x", &v); blob[j] = (uint8_t)v; }
            lights_init(NULL);
            if (!lights_load(blob)) { printf("BAD SETUP\n"); fflush(stdout); }
        } else if (!strcmp(cmd, "reset")) { // forget everything pressed, keep the setup
            uint8_t keep[SETUP_SIZE];
            memcpy(keep, S, SETUP_SIZE);
            lights_init(keep);
            memset(&F, 0, sizeof(F));
        } else if (!strcmp(cmd, "press")) { // key, t0, n, from (255 none), special (255 none)
            if (scanf("%ld %ld %ld %ld %ld", &a, &b, &c, &d, &e) != 5) return 1;
            L.p[L.np++] = (press_t){.t0 = (uint32_t)b, .n = (uint16_t)c, .i = (uint8_t)a, .from = (uint8_t)d, .special = (uint8_t)e};
        } else if (!strcmp(cmd, "event")) { // id, key, arg, t0, n, hue (turn)
            if (scanf("%ld %ld %ld %ld %ld %ld", &a, &b, &c, &d, &e, &f) != 6) return 1;
            L.e[L.ne++] = (event_t){.t0 = (uint32_t)d, .n = (uint16_t)e, .hue = (uint16_t)f, .id = (uint8_t)a, .i = (uint8_t)b, .arg = (uint8_t)c};
        } else if (!strcmp(cmd, "assistant")) {
            if (scanf("%ld", &a) != 1) return 1;
            lights_claude((uint8_t)a, 0);
        } else if (!strcmp(cmd, "hold")) { if (scanf("%ld %ld", &a, &b) != 2) return 1; L.hold[a] = (q)b;
        } else if (!strcmp(cmd, "set")) { // name value
            char name[16];
            if (scanf("%15s %ld", name, &a) != 2) return 1;
            if (!strcmp(name, "caps")) L.caps = (uint8_t)a;
            else if (!strcmp(name, "off")) L.off = (uint8_t)a;
            else if (!strcmp(name, "pick")) L.pick = (q)a;
            else if (!strcmp(name, "speed")) L.speed = (q)a;
            else if (!strcmp(name, "blaze")) L.blaze = (q)a;
            else if (!strcmp(name, "idle")) L.idle = (q)a;
            else if (!strcmp(name, "bt")) L.bt = (uint8_t)a;
        } else if (!strcmp(cmd, "frame")) { // draw exactly this state at time t, no time passing
            if (scanf("%ld", &a) != 1) return 1;
            frame_begin((uint32_t)a, (uint32_t)a);
            show();
        } else if (!strcmp(cmd, "tick")) { // let time pass to t, then draw
            if (scanf("%ld", &a) != 1) return 1;
            lights_begin((uint32_t)a, (uint32_t)a);
            show();
        } else if (!strcmp(cmd, "key")) { if (scanf("%ld %ld %ld %ld %ld", &a, &b, &c, &d, &e) != 5) return 1; lights_key((uint8_t)a, b, c, (uint8_t)d, (uint32_t)e);
        } else if (!strcmp(cmd, "fnkey")) { if (scanf("%ld %ld %ld", &a, &b, &c) != 3) return 1; lights_fnkey((uint8_t)a, b, (uint32_t)c);
        } else if (!strcmp(cmd, "layers")) { if (scanf("%ld", &a) != 1) return 1; lights_layers((uint8_t)a);
        } else if (!strcmp(cmd, "caps")) { if (scanf("%ld", &a) != 1) return 1; lights_caps(a);
        } else if (!strcmp(cmd, "lightkey")) { if (scanf("%ld %ld", &a, &b) != 2) return 1; lights_light_key((uint8_t)a, (uint32_t)b);
        } else if (!strcmp(cmd, "battery")) { if (scanf("%ld %ld", &a, &b) != 2) return 1; lights_battery((uint8_t)a, (uint32_t)b);
        } else if (!strcmp(cmd, "bt")) { if (scanf("%ld %ld", &a, &b) != 2) return 1; lights_bt((uint8_t)a, (uint32_t)b);
        } else if (!strcmp(cmd, "state")) { // what the setup is now: background, key-press effect, brightness, off, color set
            printf("%d %d %d %d %d\n", S_BG, S_PRESS, S_BRIGHT, L.off, lights_theme());
            fflush(stdout);
        } else return 2;
    }
    return 0;
}
