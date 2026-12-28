/**
 * Packs vscode-grind/ into public/grind.vsix, which the setup page offers:
 * npm run vscode:build. With --check it only says whether that file is current.
 *
 * A .vsix is a zip with two small manifests. The extension has no dependencies
 * and nothing to compile, so writing that zip here saves a packaging tool.
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const SRC = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "vscode-grind",
);
const OUT = path.join(SRC, "..", "public", "grind.vsix");

const pkg = JSON.parse(await readFile(path.join(SRC, "package.json"), "utf8"));
const names = (await readdir(SRC, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile())
  .map((f) => path.relative(SRC, path.join(f.parentPath, f.name)).replaceAll("\\", "/"))
  .sort();

const xml = (v) => String(v).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const links = {
  "Links.Source": pkg.repository.url,
  "Links.Support": pkg.bugs.url,
  "Links.Learn": pkg.homepage,
  "Branding.Color": pkg.galleryBanner.color,
  "Branding.Theme": pkg.galleryBanner.theme,
};

const files = [
  [
    "extension.vsixmanifest",
    `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="${pkg.name}" Version="${pkg.version}" Publisher="${pkg.publisher}" />
    <DisplayName>${xml(pkg.displayName)}</DisplayName>
    <Description xml:space="preserve">${xml(pkg.description)}</Description>
    <Tags>${xml(pkg.keywords.join(","))}</Tags>
    <Categories>${xml(pkg.categories.join(","))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Icon>extension/${pkg.icon}</Icon>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${pkg.engines.vscode}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />
      <Property Id="Microsoft.VisualStudio.Services.Content.Pricing" Value="${xml(pkg.pricing)}" />
${Object.entries(links)
  .map(
    ([id, value]) =>
      `      <Property Id="Microsoft.VisualStudio.Services.${id}" Value="${xml(value)}" />`,
  )
  .join("\n")}
    </Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/${pkg.icon}" Addressable="true" />
  </Assets>
</PackageManifest>
`,
  ],
  [
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${[
      ...new Set([".vsixmanifest", ...names.map((n) => path.extname(n))]),
    ]
      .map((e) => `<Default Extension="${e}" ContentType="application/octet-stream" />`)
      .join("")}</Types>
`,
  ],
  ...(await Promise.all(
    names.map(async (n) => {
      const raw = await readFile(path.join(SRC, n));
      // Git may have changed the line ends; the same source gives the same file.
      const content = n.endsWith(".png")
        ? raw
        : raw.toString("utf8").replaceAll("\r\n", "\n");
      return [`extension/${n}`, content];
    }),
  )),
];

const parts = [];
const index = [];
let offset = 0;
for (const [name, content] of files) {
  const raw = Buffer.from(content);
  const packed = deflateRawSync(raw, { level: 9 });
  const title = Buffer.from(name);
  // The fields both headers share: version, UTF-8 names, deflate, a fixed date.
  const common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0);
  common.writeUInt16LE(0x0800, 2);
  common.writeUInt16LE(8, 4);
  common.writeUInt16LE(0x5c21, 8); // 2026-01-01, so the same source gives the same file
  common.writeUInt32LE(crc32(raw), 10);
  common.writeUInt32LE(packed.length, 14);
  common.writeUInt32LE(raw.length, 18);
  common.writeUInt16LE(title.length, 22);
  const local = Buffer.concat([Buffer.from("PK\x03\x04"), common, title, packed]);
  const tail = Buffer.alloc(14);
  tail.writeUInt32LE(offset, 10);
  index.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), common, tail, title);
  parts.push(local);
  offset += local.length;
}
const directory = Buffer.concat(index);
const end = Buffer.alloc(22);
end.write("PK\x05\x06", "latin1");
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(directory.length, 12);
end.writeUInt32LE(offset, 16);
const packed = Buffer.concat([...parts, directory, end]);
if (process.argv.includes("--check")) {
  const same = packed.equals(await readFile(OUT).catch(() => Buffer.alloc(0)));
  if (!same) console.error("public/grind.vsix is old: npm run vscode:build");
  process.exit(same ? 0 : 1);
}
await writeFile(OUT, packed);
console.log(
  `${path.relative(process.cwd(), OUT)}  ${pkg.version}  ${names.length} files`,
);
