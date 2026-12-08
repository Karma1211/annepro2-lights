// Anne Pro 2 (ANSI 60%) keys in LED order. The order matches QMK's rgb_matrix
// layout for annepro2, so key i here is LED i on the keyboard.
// x, y, w are in key units (1 = one normal key). code = browser key code.
const rows = [
  [['Esc', 1, 'Escape'], ['1', 1, 'Digit1'], ['2', 1, 'Digit2'], ['3', 1, 'Digit3'], ['4', 1, 'Digit4'], ['5', 1, 'Digit5'],
   ['6', 1, 'Digit6'], ['7', 1, 'Digit7'], ['8', 1, 'Digit8'], ['9', 1, 'Digit9'], ['0', 1, 'Digit0'], ['-', 1, 'Minus'],
   ['=', 1, 'Equal'], ['Backspace', 2, 'Backspace']],
  [['Tab', 1.5, 'Tab'], ['Q', 1, 'KeyQ'], ['W', 1, 'KeyW'], ['E', 1, 'KeyE'], ['R', 1, 'KeyR'], ['T', 1, 'KeyT'],
   ['Y', 1, 'KeyY'], ['U', 1, 'KeyU'], ['I', 1, 'KeyI'], ['O', 1, 'KeyO'], ['P', 1, 'KeyP'], ['[', 1, 'BracketLeft'],
   [']', 1, 'BracketRight'], ['\\', 1.5, 'Backslash']],
  [['Caps', 1.75, 'CapsLock'], ['A', 1, 'KeyA'], ['S', 1, 'KeyS'], ['D', 1, 'KeyD'], ['F', 1, 'KeyF'], ['G', 1, 'KeyG'],
   ['H', 1, 'KeyH'], ['J', 1, 'KeyJ'], ['K', 1, 'KeyK'], ['L', 1, 'KeyL'], [';', 1, 'Semicolon'], ["'", 1, 'Quote'],
   ['Enter', 2.25, 'Enter']],
  [['Shift', 2.25, 'ShiftLeft'], ['Z', 1, 'KeyZ'], ['X', 1, 'KeyX'], ['C', 1, 'KeyC'], ['V', 1, 'KeyV'], ['B', 1, 'KeyB'],
   ['N', 1, 'KeyN'], ['M', 1, 'KeyM'], [',', 1, 'Comma'], ['.', 1, 'Period'], ['/', 1, 'Slash'], ['Shift', 2.75, 'ShiftRight']],
  [['Ctrl', 1.25, 'ControlLeft'], ['Cmd', 1.25, 'MetaLeft'], ['Alt', 1.25, 'AltLeft'], ['', 6.25, 'Space'],
   ['Alt', 1.25, 'AltRight'], ['FN1', 1.25, null], ['FN2', 1.25, null], ['Ctrl', 1.25, 'ControlRight']],
];

export const KEYS = [];
rows.forEach((row, y) => {
  let x = 0;
  for (const [label, w, code] of row) {
    KEYS.push({ i: KEYS.length, label, x, y, w, code, cx: x + w / 2, cy: y + 0.5 });
    x += w;
  }
});

export const COUNT = KEYS.length; // 61
export const WIDTH = 15; // keyboard is 15 units wide, 5 tall
export const OFF = '#000000';
