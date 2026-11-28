// Minimal OSC 1.0 decoder: bundles (nested), messages, types f i d h s T F N I.
// decodePacket(bytes, onMessage) calls onMessage(address, args) for every message found.

const td = new TextDecoder();

function readString(view, off) {
  let end = off;
  while (end < view.byteLength && view.getUint8(end) !== 0) end++;
  const s = td.decode(new Uint8Array(view.buffer, view.byteOffset + off, end - off));
  return [s, (end + 4) & ~3];                 // skip NUL and pad to 4
}

function decodeMessage(view, onMessage) {
  let [address, off] = readString(view, 0);
  if (off >= view.byteLength) { onMessage(address, []); return; }
  let tags;
  [tags, off] = readString(view, off);
  if (tags[0] !== ',') return;
  const args = [];
  for (let i = 1; i < tags.length; i++) {
    switch (tags[i]) {
      case 'f': args.push(view.getFloat32(off)); off += 4; break;
      case 'i': args.push(view.getInt32(off)); off += 4; break;
      case 'd': args.push(view.getFloat64(off)); off += 8; break;
      case 'h': args.push(Number(view.getBigInt64(off))); off += 8; break;
      case 's': { let s; [s, off] = readString(view, off); args.push(s); break; }
      case 'T': args.push(true); break;
      case 'F': args.push(false); break;
      case 'N': args.push(null); break;
      case 'I': args.push(Infinity); break;
      default: return;                          // unknown type: give up on this message
    }
  }
  onMessage(address, args);
}

export function decodePacket(data, onMessage) {
  const view = data instanceof DataView ? data
    : ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength)
    : new DataView(data);
  if (view.byteLength < 4) return;
  try {
    if (view.getUint8(0) === 0x23) {            // '#bundle'
      let off = 16;                             // "#bundle\0" + 8-byte timetag
      while (off + 4 <= view.byteLength) {
        const size = view.getInt32(off); off += 4;
        if (size <= 0 || off + size > view.byteLength) break;
        decodePacket(new DataView(view.buffer, view.byteOffset + off, size), onMessage);
        off += size;
      }
    } else {
      decodeMessage(view, onMessage);
    }
  } catch { /* truncated packet: ignore */ }
}
