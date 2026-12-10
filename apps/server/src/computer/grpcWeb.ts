// Just enough protobuf and gRPC-Web framing for cua-spacesd's StreamService. Field numbers
// follow cua/env/v1/stream.proto (trycua/cua), checked against a live cua-spacesd 0.19.

export type ProtoField =
  | { readonly field: number; readonly varint: number }
  | { readonly field: number; readonly bytes: Uint8Array | string };

const varint = (value: number): number[] => {
  const out: number[] = [];
  let remaining = value;
  while (remaining >= 0x80) {
    out.push((remaining % 0x80) | 0x80);
    remaining = Math.floor(remaining / 0x80);
  }
  out.push(remaining);
  return out;
};

export const encodeMessage = (fields: ReadonlyArray<ProtoField>): Uint8Array => {
  const out: number[] = [];
  for (const entry of fields) {
    if ("varint" in entry) {
      out.push(...varint(entry.field << 3), ...varint(entry.varint));
    } else {
      const bytes =
        typeof entry.bytes === "string" ? new TextEncoder().encode(entry.bytes) : entry.bytes;
      out.push(...varint((entry.field << 3) | 2), ...varint(bytes.byteLength), ...bytes);
    }
  }
  return Uint8Array.from(out);
};

export interface DecodedMessage {
  readonly varints: ReadonlyMap<number, number>;
  readonly bytes: ReadonlyMap<number, Uint8Array>;
}

/** Keeps the last value per field; repeated and fixed-width fields are skipped. */
export const decodeMessage = (bytes: Uint8Array): DecodedMessage => {
  const varints = new Map<number, number>();
  const lengthDelimited = new Map<number, Uint8Array>();
  let offset = 0;
  const readVarint = () => {
    let result = 0;
    let multiplier = 1;
    while (true) {
      if (offset >= bytes.byteLength) throw new Error("truncated protobuf varint");
      const byte = bytes[offset++]!;
      result += (byte & 0x7f) * multiplier;
      if ((byte & 0x80) === 0) return result;
      multiplier *= 0x80;
    }
  };
  while (offset < bytes.byteLength) {
    const key = readVarint();
    const field = Math.floor(key / 8);
    switch (key & 7) {
      case 0:
        varints.set(field, readVarint());
        break;
      case 1:
        offset += 8;
        break;
      case 2: {
        const length = readVarint();
        if (offset + length > bytes.byteLength) throw new Error("truncated protobuf field");
        lengthDelimited.set(field, bytes.subarray(offset, offset + length));
        offset += length;
        break;
      }
      case 5:
        offset += 4;
        break;
      default:
        throw new Error("unsupported protobuf wire type");
    }
  }
  return { varints, bytes: lengthDelimited };
};

export const decodeString = (message: DecodedMessage, field: number) => {
  const bytes = message.bytes.get(field);
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
};

export const frameGrpcWeb = (message: Uint8Array): Uint8Array => {
  const out = new Uint8Array(5 + message.byteLength);
  new DataView(out.buffer).setUint32(1, message.byteLength);
  out.set(message, 5);
  return out;
};

export interface GrpcWebResponse {
  readonly message: Uint8Array | undefined;
  /** From the trailer frame; trailers-only responses carry it in HTTP headers instead. */
  readonly trailers: ReadonlyMap<string, string>;
}

export const parseGrpcWebBody = (body: Uint8Array): GrpcWebResponse => {
  let message: Uint8Array | undefined;
  const trailers = new Map<string, string>();
  let offset = 0;
  while (offset + 5 <= body.byteLength) {
    const flag = body[offset]!;
    const length = new DataView(body.buffer, body.byteOffset + offset + 1, 4).getUint32(0);
    const start = offset + 5;
    if (start + length > body.byteLength) throw new Error("truncated grpc-web frame");
    const frame = body.subarray(start, start + length);
    if ((flag & 0x80) !== 0) {
      for (const line of new TextDecoder().decode(frame).split("\r\n")) {
        const colon = line.indexOf(":");
        if (colon > 0)
          trailers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
      }
    } else if (message === undefined) {
      message = frame;
    }
    offset = start + length;
  }
  return { message, trailers };
};

export const GrpcStatus = { ok: 0, permissionDenied: 7, unauthenticated: 16 } as const;
