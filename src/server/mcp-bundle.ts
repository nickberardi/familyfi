import { readFile } from "node:fs/promises";
import path from "node:path";
import { APP_VERSION } from "@/lib/version";

/** FamilyFi's MCP server, one file that runs on Node with nothing installed. */
export function mcpServerSource(): Promise<Buffer> {
  return readFile(path.join(process.cwd(), "mcp/familyfi-mcp.mjs"));
}

/**
 * The Claude Desktop extension: an MCP Bundle, a zip of `manifest.json` and the server, which Claude
 * Desktop runs with the Node it ships (github.com/modelcontextprotocol/mcpb, manifest 0.3).
 */
export async function mcpBundle(): Promise<Buffer> {
  const manifest = {
    manifest_version: "0.3",
    name: "familyfi",
    display_name: "FamilyFi",
    version: APP_VERSION,
    description: "Read and control your FamilyFi household's internet rules, pauses and devices from the home network.",
    long_description:
      "Connects with a pairing code from Connect an agent on the Pair Device page of the FamilyFi web app, with the scope you choose there. It works on the home network only, and you can revoke it from Pair Device.",
    author: { name: "FamilyFi", url: "https://getfamilyfi.com" },
    homepage: "https://getfamilyfi.com",
    server: {
      type: "node",
      entry_point: "server/familyfi-mcp.mjs",
      mcp_config: { command: "node", args: ["${__dirname}/server/familyfi-mcp.mjs"] },
    },
  };
  return storedZip([
    { name: "manifest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) },
    { name: "server/familyfi-mcp.mjs", data: await mcpServerSource() },
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 1 January 1980, the first date a zip can hold; its files carry no meaningful time. */
const DOS_DATE = (1 << 5) | 1;

/** A zip with its files stored uncompressed: small, and any unzip reads it. */
export function storedZip(files: { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const crc = crc32(file.data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // version needed
    header.writeUInt16LE(0x0800, 6); // UTF-8 names
    header.writeUInt16LE(0, 8); // stored
    header.writeUInt16LE(0, 10); // time
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(file.data.length, 18);
    header.writeUInt32LE(file.data.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, name, file.data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4); // made by
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(file.data.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += header.length + name.length + file.data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
