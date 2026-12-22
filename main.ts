// Fastest Phone Normalizer.
// Reads the sole /input/<id>.in file (one messy phone number per
// line, LF or CR LF terminated) and writes /output/<id>.out with
// one line per input line: the number in E.164 form, or INVALID.
// The seven reading steps and the 46-calling-code table are the
// bounty's exact rules: an extension tail (x / ext / ext. /
// extension / #, then 1-6 digits) is dropped, noise characters
// are removed, one international prefix (+, 00 or 011) is taken,
// ten bare digits beginning 2-9 are a North American number, one
// trunk 0 after the calling code is dropped where the table
// gives one, and the national number must have a listed length
// (Italy keeps a leading 0; +1 numbers begin 2-9).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

// Calling code -> trunk flag (bit 15) | bitmask of allowed
// national-number lengths (bit n set means length n is allowed).
const TRUNK = 1 << 15;
const TABLE: Record<string, number> = {
  "1": 1 << 10,
  "20": TRUNK | (1 << 8) | (1 << 9) | (1 << 10),
  "27": TRUNK | (1 << 9),
  "30": 1 << 10,
  "31": TRUNK | (1 << 9),
  "32": TRUNK | (1 << 8) | (1 << 9),
  "33": TRUNK | (1 << 9),
  "34": 1 << 9,
  "39": (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11),
  "40": TRUNK | (1 << 9),
  "41": TRUNK | (1 << 9),
  "44": TRUNK | (1 << 9) | (1 << 10),
  "45": 1 << 8,
  "46": TRUNK | (1 << 7) | (1 << 8) | (1 << 9),
  "47": 1 << 8,
  "48": 1 << 9,
  "49": TRUNK | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11),
  "51": TRUNK | (1 << 8) | (1 << 9),
  "52": 1 << 10,
  "55": TRUNK | (1 << 10) | (1 << 11),
  "56": 1 << 9,
  "60": TRUNK | (1 << 8) | (1 << 9) | (1 << 10),
  "61": TRUNK | (1 << 9),
  "64": TRUNK | (1 << 8) | (1 << 9) | (1 << 10),
  "65": 1 << 8,
  "66": TRUNK | (1 << 8) | (1 << 9),
  "81": TRUNK | (1 << 9) | (1 << 10),
  "82": TRUNK | (1 << 8) | (1 << 9) | (1 << 10),
  "84": TRUNK | (1 << 9) | (1 << 10),
  "86": TRUNK | (1 << 10) | (1 << 11),
  "90": TRUNK | (1 << 10),
  "91": TRUNK | (1 << 10),
  "92": TRUNK | (1 << 9) | (1 << 10),
  "94": TRUNK | (1 << 9),
  "212": TRUNK | (1 << 9),
  "234": TRUNK | (1 << 8) | (1 << 10),
  "254": TRUNK | (1 << 9),
  "351": 1 << 9,
  "353": TRUNK | (1 << 7) | (1 << 8) | (1 << 9),
  "380": TRUNK | (1 << 9),
  "420": 1 << 9,
  "852": 1 << 8,
  "886": TRUNK | (1 << 8) | (1 << 9),
  "966": TRUNK | (1 << 9),
  "971": TRUNK | (1 << 8) | (1 << 9),
  "972": TRUNK | (1 << 8) | (1 << 9),
};

const INVALID = "INVALID";

// Is the tail starting at index i of s a well-formed extension?
// Marker, optional spaces/tabs, 1-6 digits, optional spaces/tabs, end.
function goodExtension(s: string, i: number): boolean {
  const n = s.length;
  const c = s.charCodeAt(i) | 32; // fold A-Z onto a-z
  let j = i;
  if (s[i] === "#") {
    j = i + 1;
  } else if (c === 120) {
    // x
    j = i + 1;
  } else if (c === 101) {
    // e: extension | ext. | ext, longest first
    const rest = s.slice(i, i + 9).toLowerCase();
    if (rest === "extension") j = i + 9;
    else if (rest.startsWith("ext.")) j = i + 4;
    else if (rest.startsWith("ext")) j = i + 3;
    else return false;
  } else {
    return false;
  }
  while (j < n && (s[j] === " " || s[j] === "\t")) j++;
  let digits = 0;
  while (j < n && s[j] >= "0" && s[j] <= "9") {
    j++;
    digits++;
  }
  if (digits < 1 || digits > 6) return false;
  while (j < n && (s[j] === " " || s[j] === "\t")) j++;
  return j === n;
}

function normalize(s: string): string {
  const n = s.length;
  let digits = "";
  let plus = false;
  for (let i = 0; i < n; i++) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      digits += ch;
    } else if (ch === "+") {
      if (plus || digits.length > 0) return INVALID;
      plus = true;
    } else if (
      ch === " " || ch === "\t" || ch === "-" || ch === "." ||
      ch === "/" || ch === "(" || ch === ")"
    ) {
      // noise, removed wherever it stands
    } else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === "#") {
      if (!goodExtension(s, i)) return INVALID;
      break;
    } else {
      return INVALID;
    }
  }
  if (digits.length === 0) return INVALID;

  let d = digits;
  if (!plus) {
    if (d.startsWith("00")) d = d.slice(2);
    else if (d.startsWith("011")) d = d.slice(3);
    else if (d[0] === "0") return INVALID;
    else if (d.length === 10 && d[0] >= "2") return "+1" + d;
  }

  // Calling code: no table code begins with another, so the
  // first length that matches is the only one that can.
  let codeLen = 0;
  let info = 0;
  if (d[0] === "1") {
    codeLen = 1;
    info = TABLE["1"];
  } else {
    // Slice each candidate prefix once and reuse the lookup result,
    // rather than slicing and hashing the same prefix twice.
    const two = d.length >= 2 ? TABLE[d.slice(0, 2)] : undefined;
    const three = two === undefined && d.length >= 3 ? TABLE[d.slice(0, 3)] : undefined;
    if (two !== undefined) {
      codeLen = 2;
      info = two;
    } else if (three !== undefined) {
      codeLen = 3;
      info = three;
    } else {
      return INVALID;
    }
  }

  let national = d.slice(codeLen);
  if ((info & TRUNK) !== 0 && national[0] === "0") national = national.slice(1);
  const nationalLen = national.length;
  if (nationalLen === 0) return INVALID;
  if ((info & (1 << nationalLen)) === 0) return INVALID;
  const callingCode = d.slice(0, codeLen);
  if (callingCode === "1") {
    if (national[0] < "2") return INVALID;
  } else if (callingCode !== "39" && national[0] === "0") {
    return INVALID;
  }
  return "+" + callingCode + national;
}

const inputName = readdirSync("/input").filter((f) => f.endsWith(".in"))[0];
const text = readFileSync("/input/" + inputName, "utf8");
const lines = text.split("\n");
// Every line ends with LF, so a trailing empty piece after the
// last LF is not a line. A file with no final LF keeps its last
// line; an empty file has no lines.
if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
const out: string[] = new Array(lines.length);
for (let i = 0; i < lines.length; i++) {
  let line = lines[i];
  if (line.endsWith("\r")) line = line.slice(0, -1);
  out[i] = normalize(line);
}
mkdirSync("/output", { recursive: true });
writeFileSync(
  "/output/" + inputName.replace(/\.in$/, ".out"),
  out.length === 0 ? "" : out.join("\n") + "\n",
);
