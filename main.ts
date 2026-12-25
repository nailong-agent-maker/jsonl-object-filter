import { readFileSync, writeSync } from 'fs';

const b = readFileSync(process.argv[2]);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// Iterative RFC 8259 validator for a single top-level object, used only
// when JSON.parse refuses a line for depth (RangeError). Works on raw
// bytes: strict UTF-8 inside strings, JSON whitespace only outside them.
function validateObject(start, end) {
  let i = start;
  const skipWs = () => {
    while (i < end && (b[i] === 32 || b[i] === 9 || b[i] === 13)) i++;
  };
  const parseString = () => {
    // b[i] is the opening quote; returns index past the closing quote or -1.
    i++;
    while (i < end) {
      const c = b[i];
      if (c === 34) {
        i++;
        return i;
      }
      if (c === 92) {
        if (i + 1 >= end) return -1;
        const e = b[i + 1];
        if (e === 117) {
          // \uXXXX
          if (i + 5 >= end) return -1;
          for (let j = i + 2; j < i + 6; j++) {
            const h = b[j];
            const hex =
              (h >= 48 && h <= 57) || (h >= 65 && h <= 70) || (h >= 97 && h <= 102);
            if (!hex) return -1;
          }
          i += 6;
        } else if (
          e === 34 || e === 92 || e === 47 || e === 98 ||
          e === 102 || e === 110 || e === 114 || e === 116
        ) {
          i += 2;
        } else {
          return -1;
        }
        continue;
      }
      if (c < 32) return -1;
      if (c < 128) {
        i++;
        continue;
      }
      // Strict UTF-8 sequence (no overlong forms, no surrogates).
      let len = 0;
      let lo = 128;
      let hi = 191;
      if (c >= 194 && c <= 223) len = 2;
      else if (c === 224) { len = 3; lo = 160; }
      else if (c >= 225 && c <= 236) len = 3;
      else if (c === 237) { len = 3; hi = 159; }
      else if (c >= 238 && c <= 239) len = 3;
      else if (c === 240) { len = 4; lo = 144; }
      else if (c >= 241 && c <= 243) len = 4;
      else if (c === 244) { len = 4; hi = 143; }
      else return -1;
      if (i + len > end) return -1;
      if (b[i + 1] < lo || b[i + 1] > hi) return -1;
      for (let j = i + 2; j < i + len; j++) {
        if (b[j] < 128 || b[j] > 191) return -1;
      }
      i += len;
    }
    return -1;
  };
  const parseNumber = () => {
    if (b[i] === 45) i++;
    if (i >= end) return -1;
    if (b[i] === 48) {
      i++;
    } else if (b[i] >= 49 && b[i] <= 57) {
      while (i < end && b[i] >= 48 && b[i] <= 57) i++;
    } else {
      return -1;
    }
    if (i < end && b[i] === 46) {
      i++;
      if (i >= end || b[i] < 48 || b[i] > 57) return -1;
      while (i < end && b[i] >= 48 && b[i] <= 57) i++;
    }
    if (i < end && (b[i] === 101 || b[i] === 69)) {
      i++;
      if (i < end && (b[i] === 43 || b[i] === 45)) i++;
      if (i >= end || b[i] < 48 || b[i] > 57) return -1;
      while (i < end && b[i] >= 48 && b[i] <= 57) i++;
    }
    return i;
  };
  const parseLiteral = (word) => {
    for (let j = 0; j < word.length; j++) {
      if (i + j >= end || b[i + j] !== word.charCodeAt(j)) return -1;
    }
    i += word.length;
    return i;
  };

  skipWs();
  if (i >= end || b[i] !== 123) return false;
  const stack = [123];
  i++;
  // expect: 0 key-or-end, 1 key, 2 colon, 3 value, 4 value-or-end, 5 after
  let expect = 0;
  while (stack.length) {
    skipWs();
    if (i >= end) return false;
    const c = b[i];
    const top = stack[stack.length - 1];
    if (expect === 0 || expect === 1) {
      if (expect === 0 && c === 125) {
        stack.pop();
        i++;
        expect = 5;
      } else if (c === 34 && parseString() !== -1) {
        expect = 2;
      } else {
        return false;
      }
    } else if (expect === 2) {
      if (c !== 58) return false;
      i++;
      expect = 3;
    } else if (expect === 3 || expect === 4) {
      if (expect === 4 && c === 93) {
        stack.pop();
        i++;
        expect = 5;
      } else if (c === 123) {
        stack.push(123);
        i++;
        expect = 0;
      } else if (c === 91) {
        stack.push(91);
        i++;
        expect = 4;
      } else if (c === 34) {
        if (parseString() === -1) return false;
        expect = 5;
      } else if (c === 116) {
        if (parseLiteral('true') === -1) return false;
        expect = 5;
      } else if (c === 102) {
        if (parseLiteral('false') === -1) return false;
        expect = 5;
      } else if (c === 110) {
        if (parseLiteral('null') === -1) return false;
        expect = 5;
      } else if (c === 45 || (c >= 48 && c <= 57)) {
        if (parseNumber() === -1) return false;
        expect = 5;
      } else {
        return false;
      }
    } else {
      // after a value inside a container
      if (c === 44) {
        i++;
        expect = top === 123 ? 1 : 3;
      } else if ((top === 123 && c === 125) || (top === 91 && c === 93)) {
        stack.pop();
        i++;
        expect = 5;
      } else {
        return false;
      }
    }
  }
  skipWs();
  return i === end;
}

function isObjectLine(start, end) {
  let i = start;
  while (i < end && (b[i] === 32 || b[i] === 9 || b[i] === 13)) i++;
  if (i >= end || b[i] !== 123) return false;
  try {
    // Fatal UTF-8 decoding (BOM kept, so JSON.parse rejects it) plus the
    // native parser: a valid line starting with '{' is an object.
    JSON.parse(decoder.decode(b.subarray(start, end)));
    return true;
  } catch (err) {
    // Extremely deep nesting can exhaust the native parser; fall back to
    // the iterative validator instead of dropping a valid object.
    if (err instanceof RangeError) return validateObject(start, end);
    return false;
  }
}

const chunks = [];
const newline = Buffer.from('\n');
let start = 0;
while (start <= b.length) {
  let end = b.indexOf(10, start);
  if (end === -1) end = b.length;
  if (end > start && isObjectLine(start, end)) {
    chunks.push(b.subarray(start, end), newline);
  }
  if (end === b.length) break;
  start = end + 1;
}
if (chunks.length) writeSync(1, Buffer.concat(chunks));
