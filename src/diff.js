/**
 * The lines of a unified diff with their line numbers on each side.
 * @param {string} text
 * @returns {{ kind: 'hunk' | 'add' | 'del' | 'same', before: number | null, after: number | null, text: string }[]}
 */
export function diffLines(text) {
  let b = 0, a = 0;
  return text.split('\n').map((l) => {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
    if (at) { b = +at[1]; a = +at[2]; }
    if (at || l[0] === '\\') return { kind: 'hunk', before: null, after: null, text: l }; // "\ No newline at end of file" has no number
    if (l[0] === '+') return { kind: 'add', before: null, after: a++, text: l };
    if (l[0] === '-') return { kind: 'del', before: b++, after: null, text: l };
    return { kind: 'same', before: b++, after: a++, text: l };
  });
}
