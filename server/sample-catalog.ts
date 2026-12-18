import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { binLengthMm, binWidthMm } from "../shared/gridfinity/bin-size";
import { binHeightMm } from "../shared/gridfinity/standard";
import { parseBinSpec } from "../shared/gridfinity/types";

const site = "https://pocketry.xyz";
const repository = "https://github.com/wcscr/pocketry";
const rawSamples = "https://raw.githubusercontent.com/wcscr/pocketry/main/samples";
const compartmentGuide = "/guides/gridfinity-compartment-bins/";
const sampleIdPrefix = "pocketry-sample-";

interface SampleDownloads {
  project: { file: string };
  model: { file: string };
}

interface SampleFiles extends SampleDownloads {
  photos?: { file: string }[];
  revisions?: { "rev-1"?: SampleDownloads };
}

interface SamplePhoto {
  file: string;
  caption: string;
}

interface SampleDescription {
  description: string;
  tools: string[];
  features: string[];
  productPage?: { name: string; url: string };
  amazonProduct?: { name: string; shortLinkId: string };
  keywords?: string[];
  preview?: string;
  /** Tutorial examples have model renders and suggested contents instead of print photos. */
  compartmentGuide?: boolean;
  detailPhotos?: SamplePhoto[];
}

interface CatalogEntry extends SampleDescription {
  slug: string;
  id: string;
  name: string;
  directory: string;
  project: string;
  model: string;
  photoRevision?: SampleDownloads;
  binType: string;
  footprint: string;
  dimensions: string;
  detailPhotos: SamplePhoto[];
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const samplePath = (slug: string) => `/samples/${slug}/`;
const assetUrl = (directory: string, file: string) =>
  `${rawSamples}/${[directory, ...file.split("/")].map(encodeURIComponent).join("/")}`;
const editorPath = (id: string) => `/bin?sample=${encodeURIComponent(id)}`;
const mm = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function loadEntries(root: string): CatalogEntry[] {
  const read = (file: string): unknown => JSON.parse(readFileSync(resolve(root, "samples", file), "utf8"));
  const { projects } = read("pocketry-sample-library.json") as { projects: { id: string; name: string; doc: { spec: unknown } }[] };
  const { samples } = read("source-files.json") as { samples: (SampleFiles & {
    directory: string; variants?: SampleFiles[];
  })[] };
  const descriptions = new Map(Object.entries(read("catalog.json") as Record<string, SampleDescription>));
  const files = new Map<string, SampleFiles & { directory: string }>();
  for (const { directory, variants = [], ...primary } of samples) {
    for (const design of [primary, ...variants]) {
      const slug = design.project.file.replace(/\.pocketry\.json$/, "");
      if (files.has(slug)) throw new Error(`Duplicate public sample: ${slug}`);
      files.set(slug, { ...design, directory });
    }
  }
  const entries = projects.map(({ id, name, doc }) => {
    const slug = id.slice(sampleIdPrefix.length);
    const assets = files.get(slug);
    const content = descriptions.get(slug);
    if (!id.startsWith(sampleIdPrefix) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !assets || !content) {
      throw new Error(`Missing public catalog data for sample ${id}`);
    }
    files.delete(slug);
    descriptions.delete(slug);
    const spec = parseBinSpec(doc.spec);
    const binType = spec.pegBottom ? "ULTIM8-compatible fixture" : spec.flatBottom ? "Flat-bottom bin" : "Gridfinity bin";
    const footprint = spec.footprint.kind === "custom" ? "custom footprint" : `${spec.footprint.kind} footprint`;
    const preview = content.preview ?? assets.photos?.[0]?.file;
    const pocketPhotos = (assets.photos ?? []).map(photo => photo.file)
      .filter(file => file !== preview && /^photos\/printed-bin-(pocket|empty)[.-]/.test(file))
      .map(file => ({
        file,
        caption: file.includes("printed-bin-empty") ? "Empty printed bin" : "Pocket view with the tool removed",
      }));
    return {
      ...content, id, slug, name, binType, footprint, directory: assets.directory,
      preview, detailPhotos: [...pocketPhotos, ...(content.detailPhotos ?? [])],
      project: assetUrl(assets.directory, assets.project.file),
      model: assetUrl(assets.directory, assets.model.file),
      photoRevision: assets.revisions?.["rev-1"],
      dimensions: `${mm.format(binWidthMm(spec))} × ${mm.format(binLengthMm(spec))} mm ${spec.footprint.kind === "custom" ? "bounding footprint" : "footprint"} · ${mm.format(binHeightMm(spec.heightUnits))} mm body height${spec.lip === "standard" ? " before the stacking lip" : ""}`,
    };
  });
  if (files.size || descriptions.size) throw new Error("Public catalog data contains entries outside the bundled sample library");
  return entries;
}

function page(path: string, title: string, description: string, content: string, scripts = ""): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="description" content="${escape(description)}" />
  <link rel="canonical" href="${site}${path}" />
  <link rel="describedby" href="/llms.txt" />
  <link rel="icon" href="/favicon.ico" />
  <link rel="stylesheet" href="/guides.css" />
  <title>${escape(title)} | Pocketry</title>
  ${scripts}
</head>
<body>
  <header><nav aria-label="Pocketry">
    <a class="brand" href="/">Pocketry</a>
    <a href="/gridfinity-bin-generator/">Bin generator</a>
    <a href="/samples/">Sample designs</a>
    <a href="/quick-start/">Quick start</a>
  </nav></header>
  <main>${content}</main>
  <footer><nav aria-label="Related pages">
    <a href="${repository}/tree/main/samples">Print notes and attribution on GitHub</a>
    <a href="/feedback">Send feedback</a>
  </nav></footer>
</body>
</html>
`;
}

function sampleLinks(entry: CatalogEntry): string {
  return `<div class="links">
    <a class="open-sample" href="${escape(editorPath(entry.id))}" aria-label="Open in Pocketry – ${escape(entry.name)}">Open in Pocketry</a>
    <a href="${escape(entry.project)}">Editable project (.pocketry.json)</a>
    <a href="${escape(entry.model)}">Print model (.3mf)</a>
  </div>`;
}

function sampleIndex(entries: CatalogEntry[]): string {
  const rows = entries.map(entry => `<li id="${entry.slug}" data-keywords="${escape([...entry.features, ...(entry.keywords ?? [])].join(" "))}">
      ${entry.preview ? `<img class="sample-thumbnail" src="${escape(assetUrl(entry.directory, entry.preview))}" alt="" width="72" height="72" loading="lazy" decoding="async" />` : ""}
      <div>
        <h3><a href="${samplePath(entry.slug)}">${escape(entry.name)}</a></h3>
        <p>${escape(entry.binType)}, ${escape(entry.footprint)} · ${escape(entry.tools.join("; "))}</p>
        ${sampleLinks(entry)}
      </div>
    </li>`);
  return page("/samples/", "Gridfinity Bin Designs – Editable Projects & Free 3MF Downloads",
    "Find a Gridfinity bin by tool, brand or model. See photos of printed bins, edit a project in Pocketry or download a free 3MF for your slicer.", `
  <h1>Pocketry sample projects</h1>
  <p>Open a sample to save an editable copy in Pocketry or download a 3MF to print. If a design is open, choose Save and open to keep it.</p>
  <p>Choose <strong>Download editable backup</strong> to keep a project file. Check the fit with your own tools before printing a full bin.</p>
  <p><a href="${rawSamples}/pocketry-sample-library.json">Download the entire editable library</a> to import all designs in <a href="/bin">Bin</a> via <strong>Library → Import library</strong>.</p>
  <p>New to plain bins? <a href="${compartmentGuide}">Make a six-compartment screw organizer</a> from an open bin.</p>
  <h2>Designs and downloads</h2>
  <div id="sample-search" class="sample-search" hidden>
    <label for="sample-query">Search sample designs</label>
    <input type="search" id="sample-query" placeholder="Tool, brand, model, or feature" />
    <p id="sample-search-status" role="status"></p>
  </div>
  <ul class="sample-list">${rows.join("\n    ")}</ul>`, '<script src="/sample-search.js" defer></script>');
}

function sampleImages(entry: CatalogEntry): string {
  const images = [...entry.detailPhotos];
  if (entry.preview) images.unshift({
    file: entry.preview,
    caption: entry.compartmentGuide ? "3D render · not print-tested" : entry.preview.endsWith(".svg") ? "Bin layout" : "Printed bin with tools in place",
  });
  if (images.length === 0) return "";
  return `<div class="sample-photos">
    ${images.map(({ file, caption }, index) => `<figure class="sample-preview">
      <img src="${escape(assetUrl(entry.directory, file))}" alt="${escape(`${caption} for ${entry.name}`)}"${index ? ' loading="lazy"' : ""} />
      <figcaption>${escape(caption)}</figcaption>
    </figure>`).join("\n    ")}
  </div>`;
}

function samplePage(entry: CatalogEntry, entries: CatalogEntry[]): string {
  const variants = entries.filter(other => other.directory === entry.directory && other.id !== entry.id);
  const product = entry.amazonProduct;
  const productPage = entry.productPage;
  if (productPage && new URL(productPage.url).protocol !== "https:") {
    throw new Error(`Expected an HTTPS product page for ${entry.slug}`);
  }
  const original = entry.photoRevision;
  return page(samplePath(entry.slug), `${entry.name} | ${entry.binType}`, entry.description, `
  <h1>${escape(entry.name)}</h1>
  <p>${escape(entry.description)}</p>
  ${sampleLinks(entry)}
  <p>Open in Pocketry saves an editable copy. If you have a design open, choose Save and open to keep it.</p>
  ${original ? `<p>Rev 1 (shown in the photos):
    <a href="${escape(assetUrl(entry.directory, original.project.file))}">Editable project</a> ·
    <a href="${escape(assetUrl(entry.directory, original.model.file))}">Print model</a></p>` : ""}
  <dl class="sample-details">
    <dt>${entry.compartmentGuide ? "Suggested contents" : "Tools"}</dt><dd>${escape(entry.tools.join("; "))}</dd>
    <dt>Bin type</dt><dd>${escape(entry.binType)}</dd>
    <dt>Bin dimensions</dt><dd>${escape(entry.dimensions)}</dd>
  </dl>
  ${productPage ? `<p><a href="${escape(productPage.url)}">${escape(productPage.name)}</a></p>` : ""}
  ${product ? `<p><a href="https://link.amazon/${encodeURIComponent(product.shortLinkId)}" rel="sponsored">${escape(product.name)} on Amazon</a> (paid link).
    As an Amazon Associate I earn from qualifying purchases. Purchases made through this link support maintenance and development of Pocketry.xyz.</p>` : ""}
  <h2>Design features</h2>
  <ul>
    ${entry.features.map(feature => `<li>${escape(feature)}</li>`).join("\n    ")}
  </ul>
  ${sampleImages(entry)}
  ${entry.compartmentGuide ? `<p><a href="${compartmentGuide}">Follow the compartment bin tutorial</a> to adjust the size, dividers and labels.</p>`
    : `<p>Check the dimensions and print a fit check if you adapt the design. <a href="${repository}/tree/main/samples/${encodeURIComponent(entry.directory)}">See the original sample notes for fit and print details</a>.</p>`}
  ${variants.length ? `<h2>Related designs</h2><ul>${variants.map(other =>
    `<li><a href="${samplePath(other.slug)}">${escape(other.name)}</a></li>`).join("")}</ul>` : ""}`);
}

/** The catalog, stable detail pages, and sitemap are built from the same entries. */
export function buildPublicSampleFiles(root: string): Map<string, string> {
  const entries = loadEntries(root);
  const files = new Map([["samples/index.html", sampleIndex(entries)]]);
  for (const entry of entries) files.set(`${samplePath(entry.slug).slice(1)}index.html`, samplePage(entry, entries));
  const routes = ["/", "/gridfinity-bin-generator/", compartmentGuide, "/quick-start/", "/samples/", ...entries.map(entry => samplePath(entry.slug))];
  files.set("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes.map(route => `  <url><loc>${site}${route}</loc></url>`).join("\n")}
</urlset>
`);
  return files;
}

export function publicSampleCatalogPlugin(root: string): Plugin {
  return {
    name: "pocketry-public-samples",
    generateBundle() {
      for (const [fileName, source] of buildPublicSampleFiles(root)) this.emitFile({ type: "asset", fileName, source });
    },
    configureServer(server) {
      const files = buildPublicSampleFiles(root);
      // Run after Vite's built-in host and file access checks.
      return () => server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const path = req.url?.split("?", 1)[0] ?? "";
        const fileName = path.replace(/^\//, "").replace(/\/$/, "");
        const content = files.get(fileName) ?? files.get(`${fileName}/index.html`);
        if (content === undefined) return next();
        res.setHeader("Content-Type", fileName === "sitemap.xml" ? "application/xml; charset=utf-8" : "text/html; charset=utf-8");
        res.end(req.method === "HEAD" ? undefined : content);
      });
    },
  };
}
