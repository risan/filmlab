/** Packs files into one ZIP without compressing them: photos are compressed already. */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;

  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }

  return c >>> 0;
});

async function crc32(blob: Blob): Promise<number> {
  const reader = blob.stream().getReader();
  let crc = 0xffffffff;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      return (crc ^ 0xffffffff) >>> 0;
    }

    for (const byte of value) {
      crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
    }
  }
}

export class ZipWriter {
  private readonly parts: BlobPart[] = [];
  private readonly directory: Uint8Array<ArrayBuffer>[] = [];
  size = 0;

  async add(name: string, file: Blob, modified = new Date()): Promise<void> {
    const encoded = new TextEncoder().encode(name);
    const time =
      (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
    const date =
      ((modified.getFullYear() - 1980) << 9) |
      ((modified.getMonth() + 1) << 5) |
      modified.getDate();
    const crc = await crc32(file);
    // Fields shared by the header in front of the file and the entry in the directory at the end.
    const shared = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true); // names are UTF-8
      view.setUint16(at + 4, 0, true);
      view.setUint16(at + 6, time, true);
      view.setUint16(at + 8, date, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, file.size, true);
      view.setUint32(at + 18, file.size, true);
      view.setUint16(at + 22, encoded.length, true);
    };
    const local = new Uint8Array(30 + encoded.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    shared(localView, 4);
    local.set(encoded, 30);

    const entry = new Uint8Array(46 + encoded.length);
    const entryView = new DataView(entry.buffer);
    entryView.setUint32(0, 0x02014b50, true);
    entryView.setUint16(4, 20, true);
    shared(entryView, 6);
    entryView.setUint32(42, this.size, true);
    entry.set(encoded, 46);

    this.parts.push(local, file);
    this.directory.push(entry);
    this.size += local.length + file.size;
  }

  finish(): Blob {
    const length = this.directory.reduce((sum, entry) => sum + entry.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.directory.length, true);
    end.setUint16(10, this.directory.length, true);
    end.setUint32(12, length, true);
    end.setUint32(16, this.size, true);

    return new Blob([...this.parts, ...this.directory, end.buffer], { type: "application/zip" });
  }
}
