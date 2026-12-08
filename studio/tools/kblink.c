// The Mac's side of the line to the Anne Pro 2 over Bluetooth.
// The keyboard's Bluetooth chip only carries key presses to the Mac and the lock lights back. Every write of the
// lock lights reaches the keyboard's main chip, changed or not, about 30 a second, so the Caps Lock bit doubles as
// a slow line: one write per bit, in runs less than a second apart (firmware/tamer/keymap.c has the format).
// The Mac's own Caps Lock is never touched, and the true Caps Lock light is written again after each message.
//
//   kblink check          can this program reach the keyboard? (it never asks for permission)
//   kblink send 0101 ...  send messages now: type and data in hex (0101 = Claude is working)
//   kblink hook           what a Claude hook runs, with the light server's answer on stdin. Unless that says "skip",
//                         a copy of this program stays in the background as the courier between the light server and
//                         the keyboard (the one before it steps down):
//                           - every second it asks the server what to send (Claude working or finished, lights changed
//                             on the page, the clock, a light show) and sends it,
//                           - it tells the server which keys are pressed on the Anne Pro, and what the keyboard
//                             says about FN1 / FN2 and its light keys, so the page can show them.
//                             Only that keyboard, only to the light server on this Mac, nothing is stored.
//
// macOS only lets a program write to a keyboard or see its keys if it has Input Monitoring. Started from a Claude hook
// it has that through Claude; the light server (node, started at login) does not, which is why this courier exists.
// Without the right this program does nothing and asks nothing.
// Build: cc -O2 -o studio/tools/kblink studio/tools/kblink.c -framework IOKit -framework CoreFoundation
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/hid/IOHIDLib.h>
#include <IOKit/hidsystem/IOHIDLib.h>
#include <IOKit/hidsystem/IOHIDParameter.h>
#include <arpa/inet.h>
#include <fcntl.h>
#include <mach-o/dyld.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#define PIDFILE "/tmp/annepro2-kblink.pid"
#define LOCKFILE "/tmp/annepro2-kblink.lock"
#define LOGFILE "/tmp/annepro2-kblink.log" // one line per message, for looking back
#define PORT 4321                          // the light server

static bool           courier; // the background copy: keeps the keyboard open and gives way to a later one
static IOHIDDeviceRef kb;      // the keyboard, while the courier has it open

static double seconds(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec + t.tv_nsec / 1e9;
}
static double wall(void) {
    struct timespec t;
    clock_gettime(CLOCK_REALTIME, &t);
    return t.tv_sec + t.tv_nsec / 1e9;
}
static bool still_mine(void) { // false once a later courier has taken over
    char  buf[32] = "";
    FILE *f = fopen(PIDFILE, "r");
    if (f) { fgets(buf, sizeof(buf), f); fclose(f); }
    return atoi(buf) == getpid();
}
// GET a path from the light server. The answer's body goes to out. Returns its length, -1 if the server is not there.
static int ask(const char *path, char *out, int size) {
    int                s = socket(AF_INET, SOCK_STREAM, 0), n = 0, got;
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(PORT), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    struct timeval     wait = {1, 0};
    char               req[256], buf[8192];
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &wait, sizeof(wait));
    if (connect(s, (struct sockaddr *)&a, sizeof(a))) { close(s); return -1; }
    snprintf(req, sizeof(req), "GET %s HTTP/1.0\r\nx-link: yes\r\n\r\n", path);
    write(s, req, strlen(req));
    while (n < (int)sizeof(buf) - 1 && (got = (int)read(s, buf + n, sizeof(buf) - 1 - n)) > 0) n += got;
    close(s);
    buf[n] = 0;
    char *body = strstr(buf, "\r\n\r\n");
    if (!body) return -1;
    if (out) snprintf(out, size, "%s", body + 4);
    return (int)strlen(body + 4);
}
// A keyboard report from the Anne Pro: modifier bits, a spare byte, up to six keys held.
// The spare byte is never a key. The keyboard uses it to say what macOS cannot see, such as FN1 or FN2 going down
// (firmware/tamer/keymap.c, report()); it goes to the light server as it is.
// The keys are compared with the report before, and every key that went down or up is passed on.
static uint8_t report_buf[64], held[8];
static void on_report(void *context, IOReturn result, void *sender, IOHIDReportType type, uint32_t id, uint8_t *report, CFIndex length) {
    char path[64];
    if (id != 1 || length < 8) return;
    const uint8_t *r = length >= 9 ? report + 1 : report; // without the report number
    if (r[1]) {
        snprintf(path, sizeof(path), "/api/link/kb?b=%d", r[1]);
        ask(path, NULL, 0);
    }
    for (int bit = 0; bit < 8; bit++)
        if ((r[0] ^ held[0]) & (1 << bit)) {
            snprintf(path, sizeof(path), "/api/link/key?u=%d&d=%d", 224 + bit, (r[0] >> bit) & 1);
            ask(path, NULL, 0);
        }
    for (int pass = 0; pass < 2; pass++) { // keys let go, then keys pressed
        const uint8_t *from = pass ? r : held, *in = pass ? held : r;
        for (int j = 2; j < 8; j++) {
            if (from[j] < 4 || memchr(in + 2, from[j], 6)) continue;
            snprintf(path, sizeof(path), "/api/link/key?u=%d&d=%d", from[j], pass);
            ask(path, NULL, 0);
        }
    }
    memcpy(held, r, 8);
}
static void pump(double s) { // let key presses through for that long (0: only what is waiting)
    if (!courier) { if (s > 0) usleep((useconds_t)(s * 1e6)); return; }
    if (s > 0) CFRunLoopRunInMode(kCFRunLoopDefaultMode, s, false);
    else while (CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0, true) == kCFRunLoopRunHandledSource) ;
}
// Which Bluetooth connection a device is: macOS gives every new connection a new number.
static uint64_t kb_id;
static uint64_t id_of(IOHIDDeviceRef d) {
    uint64_t     id = 0;
    io_service_t s = IOHIDDeviceGetService(d);
    if (s) IORegistryEntryGetRegistryEntryID(s, &id);
    return id;
}
static IOHIDDeviceRef keyboard_at(bool open) { // the Anne Pro 2 as a Bluetooth keyboard (opened if asked); NULL if it is not there
    IOHIDManagerRef m = IOHIDManagerCreate(kCFAllocatorDefault, kIOHIDOptionsTypeNone);
    CFStringRef     name = CFSTR("AnnePro2"), key = CFSTR(kIOHIDProductKey);
    CFDictionaryRef match = CFDictionaryCreate(kCFAllocatorDefault, (const void **)&key, (const void **)&name, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    IOHIDManagerSetDeviceMatching(m, match);
    CFSetRef       set = IOHIDManagerCopyDevices(m);
    IOHIDDeviceRef found = NULL;
    if (set) {
        CFIndex         n = CFSetGetCount(set);
        IOHIDDeviceRef *devs = calloc(n, sizeof(*devs));
        CFSetGetValues(set, (const void **)devs);
        for (CFIndex i = 0; i < n && !found; i++) {
            CFStringRef tr = IOHIDDeviceGetProperty(devs[i], CFSTR(kIOHIDTransportKey));
            if (tr && CFStringFind(tr, CFSTR("Bluetooth"), 0).location != kCFNotFound && (!open || IOHIDDeviceOpen(devs[i], kIOHIDOptionsTypeNone) == kIOReturnSuccess)) found = (IOHIDDeviceRef)CFRetain(devs[i]);
        }
        free(devs);
        CFRelease(set);
    }
    CFRelease(match);
    CFRelease(m);
    if (found && open) kb_id = id_of(found);
    if (found && open && courier) {
        memset(held, 0, sizeof(held));
        IOHIDDeviceRegisterInputReportCallback(found, report_buf, sizeof(report_buf), on_report, NULL);
        IOHIDDeviceScheduleWithRunLoop(found, CFRunLoopGetCurrent(), kCFRunLoopDefaultMode);
    }
    return found;
}
static IOHIDDeviceRef keyboard(void) { return keyboard_at(true); }
// Is the connection we hold still the one in use? After the keyboard reconnects (FN2 + its number again, the Mac
// waking up, out of range and back) the old one stays open but deaf: no key ever arrives on it again.
static bool same_connection(void) {
    IOHIDDeviceRef now = keyboard_at(false);
    uint64_t       id = now ? id_of(now) : 0;
    if (now) CFRelease(now);
    return id == kb_id;
}
static void let_go(IOHIDDeviceRef d) {
    if (courier) IOHIDDeviceUnscheduleFromRunLoop(d, CFRunLoopGetCurrent(), kCFRunLoopDefaultMode);
    IOHIDDeviceClose(d, kIOHIDOptionsTypeNone);
    CFRelease(d);
}
static int caps_now(void) { // the Mac's real Caps Lock
    io_service_t s = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching(kIOHIDSystemClass));
    io_connect_t c;
    bool         on = false;
    if (s && IOServiceOpen(s, mach_task_self(), kIOHIDParamConnectType, &c) == KERN_SUCCESS) {
        IOHIDGetModifierLockState(c, kIOHIDCapsLockState, &on);
        IOServiceClose(c);
    }
    return on;
}
static bool write_caps(IOHIDDeviceRef d, int bit) {
    uint8_t report[2] = {1, (uint8_t)(bit ? 2 : 0)}; // report 1: the lock lights, bit 1 is Caps Lock
    bool    ok = IOHIDDeviceSetReport(d, kIOHIDReportTypeOutput, 1, report, sizeof(report)) == kIOReturnSuccess;
    pump(0);
    return ok;
}
static uint8_t crc8(const uint8_t *p, int n) {
    uint8_t c = 0;
    while (n--) {
        c ^= *p++;
        for (int k = 0; k < 8; k++) c = c & 0x80 ? (uint8_t)((c << 1) ^ 7) : (uint8_t)(c << 1);
    }
    return c;
}
// One message: type and data. Returns 0 sent, 1 keyboard not on Bluetooth, 2 a write failed, 4 a newer courier took over.
static int send_message(const uint8_t *body, int len) {
    uint8_t m[20] = {0xA7};
    if (len < 2 || len > 18) return 2;
    m[1] = (uint8_t)(body[0] << 5 | (len - 1)); // type, and how many bytes of data follow
    memcpy(m + 2, body + 1, len - 1);
    m[len + 1] = crc8(m, len + 1);
    int lock = open(LOCKFILE, O_CREAT | O_RDWR, 0600), result = 0;
    flock(lock, LOCK_EX); // one sender at a time
    if (courier && !still_mine()) result = 4; // an older courier that waited here must not speak after a newer one
    else if (!kb && !(kb = keyboard())) result = 1;
    else {
        // The keyboard takes writes less than a second apart as one run, so leave more than that after the last one.
        double last = 0, now = wall();
        if (pread(lock, &last, sizeof(last), 0) == sizeof(last) && now - last < 1.2 && now >= last) pump(1.2 - (now - last));
        int  caps = caps_now();
        bool ok = write_caps(kb, caps) && write_caps(kb, caps); // the first write of a run is read as Caps Lock: tell the truth
        for (int bit = 0; ok && bit < (len + 2) * 8; bit++) ok = write_caps(kb, (m[bit >> 3] >> (7 - (bit & 7))) & 1);
        if (ok && courier) { // the keyboard acts on the last bit: tell the server it is there (a light show starts on the page now)
            char path[80] = "/api/link/sent?m=";
            for (int j = 0; j < len; j++) snprintf(path + strlen(path), 4, "%02x", body[j]);
            ask(path, NULL, 0);
        }
        write_caps(kb, caps_now()); // and so is the last
        last = wall();
        pwrite(lock, &last, sizeof(last), 0);
        if (!ok) result = 2;
        if (!ok || !courier) { let_go(kb); kb = NULL; }
    }
    FILE *log = fopen(LOGFILE, "a");
    if (log) {
        time_t     t = time(NULL);
        struct tm *l = localtime(&t);
        if (ftell(log) > 200000) ftruncate(fileno(log), 0);
        fprintf(log, "%02d:%02d:%02d type %d", l->tm_hour, l->tm_min, l->tm_sec, body[0]);
        for (int j = 1; j < len; j++) fprintf(log, " %02x", body[j]);
        fprintf(log, ": %s\n", result == 0 ? "sent" : result == 1 ? "keyboard not on Bluetooth" : result == 4 ? "a newer courier took over" : "a write failed");
        fclose(log);
    }
    flock(lock, LOCK_UN);
    close(lock);
    return result;
}
static int send_hex(const char *hex) {
    uint8_t body[18];
    int     n = 0;
    for (; n < 18 && hex[n * 2] && hex[n * 2 + 1]; n++) {
        unsigned v;
        if (sscanf(hex + n * 2, "%2x", &v) != 1) return 2;
        body[n] = (uint8_t)v;
    }
    return send_message(body, n);
}

int main(int argc, char **argv) {
    if (argc < 2) return 64;
    if (IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) != kIOHIDAccessTypeGranted) { // never ask: no pop-up from here
        if (!strcmp(argv[1], "check")) puts("not allowed to write to keyboards (Input Monitoring)");
        return 3;
    }
    if (!strcmp(argv[1], "check")) {
        puts(keyboard() ? "ready: the Anne Pro 2 is on Bluetooth" : "allowed, but the Anne Pro 2 is not on Bluetooth");
        return 0;
    }
    if (!strcmp(argv[1], "send")) {
        int worst = 0;
        for (int i = 2; i < argc; i++) {
            int r = send_hex(argv[i]);
            if (r > worst) worst = r;
        }
        return worst;
    }
    if (!strcmp(argv[1], "hook")) { // start the courier as a program of its own and return at once
        char in[1024] = "", self[1024];
        fread(in, 1, sizeof(in) - 1, stdin);
        if (!*in || strstr(in, "\"skip\"")) return 0; // not a session that counts, or the light server is not running
        uint32_t size = sizeof(self);
        if (_NSGetExecutablePath(self, &size)) return 1;
        if (!fork()) { // a plain fork cannot use the keyboard calls on macOS, a fresh start of the program can
            setsid();
            execl(self, self, "courier", (char *)NULL);
            _exit(1);
        }
        return 0;
    }
    if (strcmp(argv[1], "courier")) return 64;

    fclose(stdout); fclose(stderr);
    FILE *f = fopen(PIDFILE, "w");
    if (f) { fprintf(f, "%d\n", getpid()); fclose(f); }
    courier = true;
    double born = seconds(), heard = born, tried = 0;
    char   in[4096], path[64];
    while (still_mine() && seconds() - born < 12 * 3600 && seconds() - heard < 120) { // gone with no Claude hook for 12 hours, or no light server for 2 minutes
        if (kb && !same_connection()) { let_go(kb); kb = NULL; tried = 0; } // reconnected: open the new connection now
        if (!kb && seconds() - tried > 5) { tried = seconds(); kb = keyboard(); } // not on Bluetooth right now: look again in a while
        snprintf(path, sizeof(path), "/api/link?caps=%d&bt=%d", caps_now(), kb ? 1 : 0);
        double asked = seconds();
        if (ask(path, in, sizeof(in)) >= 0) {
            heard = asked;
            char *p = strstr(in, "\"send\":[");
            for (p = p ? p + 8 : NULL; p && *p == '"' && still_mine();) {
                char hex[40] = "";
                sscanf(p + 1, "%39[0-9a-fA-F]", hex);
                send_hex(hex);
                p = strchr(p + 1, '"');
                p = p && p[1] == ',' ? p + 2 : NULL;
            }
            if ((p = strstr(in, "\"clock\":")) && still_mine()) { // the server's clock, moved on to when the message ends
                uint32_t c = (uint32_t)(long long)(atof(p + 8) + (seconds() - asked) * 1000 + 58 * 31);
                uint8_t  body[5] = {4, (uint8_t)c, (uint8_t)(c >> 8), (uint8_t)(c >> 16), (uint8_t)(c >> 24)};
                send_message(body, 5);
            }
        }
        pump(1);
    }
    if (kb) let_go(kb);
    if (still_mine()) unlink(PIDFILE);
    return 0;
}
