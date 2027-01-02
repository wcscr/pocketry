import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { version } from "../package.json";
import { binLengthMm, binWidthMm } from "../shared/gridfinity/bin-size";
import { binHeightMm, standardCellSpan } from "../shared/gridfinity/standard";
import { edgeRiseMm } from "../shared/gridfinity/fill";
import { parseProjectDoc } from "../shared/gridfinity/project";
import { sampleFootprint } from "./sample-footprint";

const site = "https://pocketry.xyz";
const repository = "https://github.com/wcscr/pocketry";
const rawSamples = "https://raw.githubusercontent.com/wcscr/pocketry/main/samples";
const compartmentGuide = "/guides/gridfinity-compartment-bins/";
const sampleIdPrefix = "pocketry-sample-";

interface SampleDownloads {
  project: { file: string };
  model: { file: string };
  lid?: { file: string };
  lidThreeMf?: { file: string };
  lidFitStrip?: { file: string };
  license?: string;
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
  /** Highlight the description before downloads and explain the recommended edits on the detail page. */
  printAdvice?: string;
  fitCheck?: { file: string; advice: string };
  tools: string[];
  features: string[];
  productPage?: { name: string; url: string };
  amazonProduct?: { name: string; shortLinkId: string };
  keywords?: string[];
  preview?: string;
  /** Tutorial examples have model renders and suggested contents instead of print photos. */
  compartmentGuide?: boolean;
  /** Mark a rendered sample independently of the compartment tutorial. */
  unprintedRender?: boolean;
  detailPhotos?: SamplePhoto[];
}

interface CatalogEntry extends SampleDescription {
  slug: string;
  id: string;
  name: string;
  directory: string;
  project: string;
  model: string;
  lid?: string;
  lidThreeMf?: string;
  lidFitStrip?: string;
  license?: string;
  photoRevision?: SampleDownloads;
  binType: string;
  footprint: string;
  baseSize: string;
  placement: ReturnType<typeof sampleFootprint>;
  size: string;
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
  const { projects } = read("pocketry-sample-library.json") as { projects: { id: string; name: string; doc: unknown }[] };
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
    // The portable file can refer to artwork or font data outside the spec.
    const project = parseProjectDoc(doc);
    if (!project) throw new Error(`Invalid sample project: ${slug}`);
    const { spec } = project;
    const binType = spec.pegBottom ? "ULTIM8-compatible fixture" : spec.flatBottom ? "Flat-bottom bin" : "Gridfinity bin";
    const footprint = spec.footprint.kind === "custom" ? "custom footprint" : `${spec.footprint.kind} footprint`;
    const baseSize = `${mm.format(binWidthMm(spec))} × ${mm.format(binLengthMm(spec))} mm`;
    const size = spec.footprint.kind === "custom" || spec.arbitrarySizeMm
      ? `${baseSize} · ${spec.heightUnits}u`
      : `${standardCellSpan(spec.gridX, spec.gridPitch)} × ${standardCellSpan(spec.gridY, spec.gridPitch)} × ${spec.heightUnits}u`;
    const preview = content.preview ?? assets.photos?.[0]?.file;
    const pocketPhotos = (assets.photos ?? []).map(photo => photo.file)
      .filter(file => file !== preview && /^photos\/printed-bin-(pocket|empty)[.-]/.test(file))
      .map(file => ({
        file,
        caption: file.includes("printed-bin-empty") ? "Empty printed bin" : "Pocket view with the tool removed",
      }));
    return {
      ...content, id, slug, name, binType, footprint, size, directory: assets.directory,
      baseSize,
      placement: sampleFootprint(spec),
      preview, detailPhotos: [...pocketPhotos, ...(content.detailPhotos ?? [])],
      project: assetUrl(assets.directory, assets.project.file),
      model: assetUrl(assets.directory, assets.model.file),
      lid: assets.lid && assetUrl(assets.directory, assets.lid.file),
      lidThreeMf: assets.lidThreeMf && assetUrl(assets.directory, assets.lidThreeMf.file),
      lidFitStrip: assets.lidFitStrip && assetUrl(assets.directory, assets.lidFitStrip.file),
      license: assets.license,
      photoRevision: assets.revisions?.["rev-1"],
      dimensions: `${baseSize} ${spec.footprint.kind === "custom" ? "bounding footprint" : "footprint"} · ${mm.format(binHeightMm(spec.heightUnits) + edgeRiseMm(spec))} mm body height${spec.lip === "standard" ? " before the stacking lip" : ""}`,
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
  <link rel="stylesheet" href="/gridfinity-bin-generator/guide.css" />
  <link rel="stylesheet" href="/guides.css?v=${version}" />
  <title>${escape(title)} | Pocketry</title>
  ${scripts}
</head>
<body>
  <header><nav class="wrap" aria-label="Pocketry">
    <a class="brand" href="/"><img src="/pocketry-icon.png" width="40" height="40" alt="" /><span>Pocketry<span class="brand-domain">.xyz</span></span></a>
    <a href="/gridfinity-bin-generator/">Bin generator</a>
    <a href="/samples/"${path === "/samples/" ? ' aria-current="page"' : ""}>Sample designs</a>
    <a href="/quick-start/">Photo guide</a>
  </nav></header>
  <main>${content}</main>
  <footer><nav class="wrap" aria-label="Related pages">
    <a href="/#editor">Trace a tool</a>
    <a href="/bin#editor">Design a bin</a>
    <a href="${repository}/tree/main/samples">Print notes and attribution on GitHub</a>
    <a href="/feedback">Send feedback</a>
    <a href="/about#privacy">Privacy policy</a>
  </nav></footer>
</body>
</html>
`;
}

const downloadIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>';

function sampleLinks(entry: CatalogEntry): string {
  const name = escape(entry.name);
  return `<div class="links">
    <a class="open-sample" href="${escape(editorPath(entry.id))}" aria-label="Open in Pocketry – ${name}">Open in Pocketry<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></a>
    <a href="${escape(entry.project)}" aria-label="Editable project (.pocketry.json) – ${name}">${downloadIcon}Editable project</a>
    <a href="${escape(entry.model)}" aria-label="3MF print model – ${name}">${downloadIcon}3MF model</a>
  </div>`;
}

function footprintCard(entry: CatalogEntry): string {
  const href = samplePath(entry.slug);
  const grid = entry.placement;
  if (!grid) {
    return `<div class="footprint-card"><span><strong>${escape(entry.baseSize)}</strong><br />
      ${escape(entry.binType)} · No Gridfinity feet</span></div>`;
  }
  return `<a class="footprint-card" href="${href}#footprint" aria-label="View footprint for ${escape(entry.name)} – ${grid.description}">
    <img src="${href}footprint.svg" width="60" height="40" alt="" loading="lazy" />
    <span><strong>${grid.span}</strong><br /> View ${grid.pitchName}-pitch footprint</span>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>
  </a>`;
}

function footprintDetails(entry: CatalogEntry): string {
  const grid = entry.placement;
  if (!grid) return "";
  const src = `${samplePath(entry.slug)}footprint.svg`;
  return `<section class="wrap footprint-detail" id="footprint" aria-labelledby="footprint-title">
    <div>
      <h2 id="footprint-title">Gridfinity footprint</h2>
      <p><strong>${grid.span}</strong> · ${escape(entry.baseSize)}</p>
      <p>Each outlined cell measures 42 × 42 mm. The orange squares show ${grid.count} ${grid.pitchName}-pitch ${grid.count === 1 ? "foot" : "feet"} from above${grid.count > 1 ? `, spaced ${grid.pitch} mm apart` : ""}.</p>
      <p>Line up the top left corner with a grid intersection. The extra cells around the bin show where neighboring bins can sit.</p>
    </div>
    <a href="${src}" aria-label="Enlarge footprint – ${grid.description}"><img src="${src}" width="${grid.viewWidth}" height="${grid.viewHeight}" alt="${grid.description}" /></a>
  </section>`;
}

function sampleDescription(entry: CatalogEntry, summary?: string): string {
  if (!entry.printAdvice) return `<p>${escape(summary ?? entry.description)}</p>`;
  const advice = summary === undefined
    ? `<p>${escape(entry.printAdvice)}</p>`
    : `<a href="${samplePath(entry.slug)}">How to adjust the design</a>`;
  return `<div class="print-warning"><strong>Before you print</strong>
    <p>${escape(entry.description)}</p>${advice}</div>`;
}

function sampleIndex(entries: CatalogEntry[]): string {
  const rows = entries.map(entry => {
    const keywords = [entry.binType, entry.footprint, ...entry.tools, ...entry.features, ...(entry.keywords ?? [])];
    if (entry.placement) keywords.push(`${entry.placement.pitchName}-pitch`);
    const summary = entry.tools.length === 1 && entry.tools[0].toLowerCase() === entry.name.toLowerCase()
      ? entry.features[0] ?? entry.tools[0] : entry.tools.join(" · ");
    const href = samplePath(entry.slug);
    const thumbnail = entry.preview
      ? `<a class="thumbnail" href="${href}" tabindex="-1"><img src="${escape(assetUrl(entry.directory, entry.preview))}" alt="${escape(entry.name)}" loading="lazy" decoding="async" /></a>`
      : "";
    return `<li id="${entry.slug}" data-keywords="${escape(keywords.join(" "))}">
      ${thumbnail}
      ${footprintCard(entry)}
      <h3><a href="${href}">${escape(entry.name)}</a></h3>
      <div class="card-meta">
        <p class="size">${escape(entry.size)}${entry.compartmentGuide || entry.unprintedRender ? " · Render, unprinted" : ""}</p>
        <a class="design-link" href="${href}" aria-label="Design details for ${escape(entry.name)}">Design details</a>
      </div>
      ${sampleDescription(entry, entry.unprintedRender ? `Physical print testing is pending. ${summary}` : summary)}
      ${sampleLinks(entry)}
    </li>`;
  });
  return page("/samples/", "Gridfinity Bin Designs – Editable Projects & Free 3MF Downloads",
    "Find a Gridfinity bin by tool, brand or model. See photos of printed bins, edit a project in Pocketry or download a free 3MF for your slicer.", `
  <div class="hero catalog">
    <div class="wrap">
      <div>
        <p class="eyebrow">Free Gridfinity projects</p>
        <h1>Sample designs</h1>
        <p class="intro">Open a design in Pocketry to edit your own copy, or download a 3MF to print.</p>
        <a class="library-download" href="${rawSamples}/pocketry-sample-library.json">${downloadIcon}Download the entire editable library</a>
      </div>
      <div id="sample-search" class="sample-search" hidden>
        <label for="sample-query">Find a design</label>
        <div class="search-field">
          <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input type="search" id="sample-query" placeholder="Tool, brand, model or feature" />
        </div>
        <p id="sample-search-status" role="status"></p>
      </div>
    </div>
  </div>
  <section class="wrap designs">
    <h2 class="visually-hidden">Designs and downloads</h2>
    <ul class="sample-list">${rows.join("\n    ")}</ul>
  </section>
  <section class="examples">
    <div class="wrap questions">
      <h2>Using the samples</h2>
      <div>
        <details>
          <summary>How do I save a copy?</summary>
          <p>Choose <strong>Open in Pocketry</strong>. If you have a design open, choose <strong>Save and open</strong> to keep it. Use <strong>Download editable backup</strong> for a .pocketry.json file.</p>
        </details>
        <details>
          <summary>Can I import the whole library?</summary>
          <p><a href="${rawSamples}/pocketry-sample-library.json">Download the editable library</a>, then open <a href="/bin">Bin</a> and choose <strong>Library → Import library</strong>.</p>
        </details>
        <details>
          <summary>How do I adapt a bin for my tools?</summary>
          <p>Follow the <a href="/quick-start/">Wolfbox photo tutorial</a> to trace your own tool. We highly recommend a <a href="/quick-start/#fit">quick fit test</a> before printing the full bin.</p>
          <p>For loose parts, <a href="${compartmentGuide}">make a six-compartment screw organizer</a> from a plain bin.</p>
        </details>
      </div>
    </div>
  </section>`, '<script src="/sample-search.js" defer></script>');
}

function sampleImage(entry: CatalogEntry, { file, caption }: SamplePhoto, lazy = false): string {
  return `<figure class="sample-preview">
    <img src="${escape(assetUrl(entry.directory, file))}" alt="${escape(`${caption} for ${entry.name}`)}"${lazy ? ' loading="lazy"' : ""} />
    <figcaption>${escape(caption)}</figcaption>
  </figure>`;
}

function samplePage(entry: CatalogEntry, entries: CatalogEntry[]): string {
  const variants = entries.filter(other => other.directory === entry.directory && other.id !== entry.id);
  const product = entry.amazonProduct;
  const productPage = entry.productPage;
  if (productPage && new URL(productPage.url).protocol !== "https:") {
    throw new Error(`Expected an HTTPS product page for ${entry.slug}`);
  }
  const original = entry.photoRevision;
  const caption = entry.compartmentGuide || entry.unprintedRender ? "3D render · not print-tested" : entry.preview?.endsWith(".svg") ? "Bin layout" : "Printed bin with tools in place";
  return page(samplePath(entry.slug), `${entry.name} | ${entry.binType}`, entry.description, `
  <div class="hero design">
    <div class="wrap">
      <div>
        <p class="eyebrow">${escape(entry.binType)} <span>· ${escape(entry.size)}</span></p>
        <h1>${escape(entry.name)}</h1>
        ${sampleDescription(entry)}
        ${entry.fitCheck ? `<p><a href="${escape(assetUrl(entry.directory, entry.fitCheck.file))}">Download fit check (STL)</a>
          · ${escape(entry.fitCheck.advice)}</p>` : ""}
        ${sampleLinks(entry)}
        ${entry.lid ? `<p>${entry.lidFitStrip ? `<a href="${escape(entry.lidFitStrip)}">Lid fit strip (STL)</a> · ` : ""}${entry.lidThreeMf ? `<a href="${escape(entry.lidThreeMf)}">Two-color lid (3MF)</a> · ` : ""}<a href="${escape(entry.lid)}">Matching lid (STL)</a></p>` : ""}
        ${entry.license === "CC-BY-SA-4.0" ? `<p class="note">Design by Sugarcreek Research, LLC (Pocketry.xyz) · <a rel="license" href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a></p>` : ""}
        <p class="note">Open in Pocketry saves an editable copy. If you have a design open, choose <strong>Save and open</strong> to keep it.</p>
        ${original ? `<p class="note">Rev 1 (shown in the photos) ·
          <a href="${escape(assetUrl(entry.directory, original.project.file))}">Editable project</a> ·
          <a href="${escape(assetUrl(entry.directory, original.model.file))}">Print model</a></p>` : ""}
      </div>
      ${entry.preview ? sampleImage(entry, { file: entry.preview, caption }) : ""}
    </div>
  </div>
  ${footprintDetails(entry)}
  <div class="wrap specifications">
    <section>
      <h2>Design details</h2>
      <dl class="sample-details">
        <dt>${entry.compartmentGuide ? "Suggested contents" : "Tools"}</dt><dd>${escape(entry.tools.join("; "))}</dd>
        <dt>Bin type</dt><dd>${escape(entry.binType)}, ${escape(entry.footprint)}
          ${entry.placement ? "" : "· No Gridfinity feet"}</dd>
        <dt>Bin dimensions</dt><dd>${escape(entry.dimensions)}</dd>
      </dl>
      ${productPage ? `<p><a href="${escape(productPage.url)}">${escape(productPage.name)}</a></p>` : ""}
      ${product ? `<p class="note"><a href="https://link.amazon/${encodeURIComponent(product.shortLinkId)}" rel="sponsored">${escape(product.name)} on Amazon</a> (paid link).
        As an Amazon Associate I earn from qualifying purchases. Purchases made through this link support maintenance and development of Pocketry.xyz.</p>` : ""}
    </section>
    <section>
      <h2>Design features</h2>
      <ul>
        ${entry.features.map(feature => `<li>${escape(feature)}</li>`).join("\n        ")}
      </ul>
      ${entry.slug === "wolfbox-mf70-airduster-kit" ? `<p><a href="/quick-start/">Follow the illustrated Wolfbox tutorial</a> from tool photo to printed bin.</p>` : ""}
      ${entry.compartmentGuide ? `<p><a href="${compartmentGuide}">Follow the compartment bin tutorial</a> to adjust the size, dividers and labels.</p>`
        : `<p>Check the dimensions and print a <a href="/quick-start/#fit">quick fit test</a> before the full bin. <a href="${repository}/tree/main/samples/${encodeURIComponent(entry.directory)}">See the original sample notes for fit and print details</a>.</p>`}
      ${variants.length ? `<h3>Related designs</h3><ul>${variants.map(other =>
        `<li><a href="${samplePath(other.slug)}">${escape(other.name)}</a></li>`).join("")}</ul>` : ""}
    </section>
  </div>
  ${entry.detailPhotos.length ? `<div class="examples"><div class="wrap sample-photos">
    ${entry.detailPhotos.map(photo => sampleImage(entry, photo, true)).join("\n    ")}
  </div></div>` : ""}`);
}

/** The catalog, stable detail pages, and sitemap are built from the same entries. */
export function buildPublicSampleFiles(root: string): Map<string, string> {
  const entries = loadEntries(root);
  const files = new Map([["samples/index.html", sampleIndex(entries)]]);
  for (const entry of entries) {
    const directory = samplePath(entry.slug).slice(1);
    files.set(`${directory}index.html`, samplePage(entry, entries));
    if (entry.placement) files.set(`${directory}footprint.svg`, entry.placement.svg);
  }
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
        const type = fileName.endsWith(".svg") ? "image/svg+xml" : fileName === "sitemap.xml" ? "application/xml" : "text/html";
        res.setHeader("Content-Type", `${type}; charset=utf-8`);
        res.end(req.method === "HEAD" ? undefined : content);
      });
    },
  };
}
