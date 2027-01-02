import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { version } from "../../package.json";
import sampleLibrary from "../../samples/pocketry-sample-library.json";
import sampleCatalog from "../../samples/catalog.json";
import sampleManifest from "../../samples/source-files.json";
import { EDITOR_METADATA } from "@shared/editor-metadata";
import { buildPublicSampleFiles } from "../../server/sample-catalog";
import { sampleFootprint } from "../../server/sample-footprint";
import { parseBinSpec } from "@shared/gridfinity/types";

const site = "https://pocketry.xyz";
const rawSamples = "https://raw.githubusercontent.com/wcscr/pocketry/main/samples/";
const clientRoot = resolve(import.meta.dirname, "..");
const generator = "/gridfinity-bin-generator/";
const compartments = "/guides/gridfinity-compartment-bins/";
const guideTitles = {
  [generator]: "Gridfinity Bin Generator – Custom Tool Cutouts, Plain Bins & Dividers | Pocketry",
  [compartments]: "How to Make a Gridfinity Bin with Dividers, Scoops and Labels | Pocketry",
  "/quick-start/": "How to Make Gridfinity Tool Cutouts From a Photo | Pocketry",
  "/samples/": "Gridfinity Bin Designs – Editable Projects & Free 3MF Downloads | Pocketry",
};
const guides = Object.keys(guideTitles);
const read = (file: string) => readFileSync(resolve(clientRoot, file), "utf8");
const built = buildPublicSampleFiles(resolve(clientRoot, ".."));
const parseHtml = (html: string) => new DOMParser().parseFromString(html, "text/html");
const sampleRoute = (id: string) => `/samples/${id.replace(/^pocketry-sample-/, "")}/`;
const sampleIndex = () => parseHtml(built.get("samples/index.html")!);

describe("public Pocketry guides", () => {
  it("matches the initial home metadata to the unnamed Trace tab and links both workflows", () => {
    const home = parseHtml(read("index.html"));
    expect(home.title).toBe(EDITOR_METADATA.trace.title);
    expect(home.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(EDITOR_METADATA.trace.description);
    expect([...home.querySelectorAll('link[rel="canonical"]')].map(link => link.getAttribute("href"))).toEqual([`${site}/`]);
    expect(home.querySelector('main a[href="/bin"]')).not.toBeNull();
    for (const file of ["public/llms.txt", "../README.md"]) {
      const copy = read(file);
      expect(copy).toContain("[Open Bin](https://pocketry.xyz/bin)");
      expect(copy).toMatch(/\[open Trace\]\(https:\/\/pocketry\.xyz\/\)/i);
    }
  });

  it("links the first-bin video from the generator and quick start", () => {
    const video = "https://youtu.be/0zuNKlrABJk";
    const guide = parseHtml(read("public/quick-start/index.html"));
    const shortcut = guide.querySelector<HTMLAnchorElement>('header nav a[href="https://github.com/wcscr/pocketry"] + a');
    expect(shortcut?.textContent).toBe("Tutorial");
    const link = guide.querySelector<HTMLAnchorElement>(`main a[href="${video}"]`);
    expect(link?.textContent).toContain("Your first Gridfinity bin");
    expect(link?.textContent).toContain("10:41");
    const guideShort = guide.querySelector<HTMLAnchorElement>('main a[href="https://www.youtube.com/shorts/VySyX1KOaI4"]');
    expect(guideShort?.nextElementSibling).toBe(link);
    const landing = parseHtml(read(`public${generator}index.html`));
    const tutorial = landing.querySelector<HTMLAnchorElement>(`main a[href="${video}"]`);
    expect(tutorial?.textContent).toContain("Watch the YouTube tutorial");
    expect(tutorial?.textContent).toContain("10:41");
    const short = landing.querySelector<HTMLAnchorElement>('main a[href="https://www.youtube.com/shorts/VySyX1KOaI4"]');
    expect(short?.textContent).toContain("Watch the YouTube Short");
    expect(short?.nextElementSibling).toBe(tutorial);
    expect(shortcut?.getAttribute("href")).toBe(video);
    for (const anchor of [shortcut, guideShort, link, tutorial, short]) {
      expect(anchor?.target).toBe("_blank");
      expect(anchor?.relList.contains("noopener")).toBe(true);
      expect(anchor?.relList.contains("noreferrer")).toBe(true);
    }
  });

  it("pairs each README Short with its full tutorial in project order", () => {
    const rows = read("../README.md").split("\n").filter(line => line.includes("youtube.com/shorts/"));
    expect(rows[0]).toContain("[0:28](https://www.youtube.com/shorts/VySyX1KOaI4");
    expect(rows[0]).toContain("[10:41](https://youtu.be/0zuNKlrABJk");
    expect(rows[1]).toContain("[0:23](https://www.youtube.com/shorts/f863PbuJBbU");
    expect(rows[1]).toContain("[3:23](https://youtu.be/5PxhvtqNdwQ");
  });

  it("links directly to both baseplate generators from the drawer FAQ", () => {
    const landing = parseHtml(read(`public${generator}index.html`));
    const question = [...landing.querySelectorAll("summary")].find(el => el.textContent === "Where do I get a baseplate?");
    const answer = question?.closest("details");
    expect(answer?.textContent).toContain("doesn’t plan drawer layouts or generate baseplates");
    expect(answer?.querySelector('a[href="https://gridfinity.perplexinglabs.com/pr/gridfinity-rebuilt/0/1"]')?.textContent).toBe("Perplexing Labs");
    expect(answer?.querySelector('a[href="https://gridfinitylayouttool.com/baseplate"]')?.textContent).toBe("Gridfinity Layout Tool");
  });

  it("matches the editor's current fit, export and backup choices", () => {
    const guide = parseHtml(read("public/quick-start/index.html")).body.textContent;
    for (const label of ["Extra pocket clearance", "Save 3MF", "One color", "Multicolor", "Separate parts",
      "Bambu Studio", "PrusaSlicer", "Download editable backup", "Save to Library", "All settings"]) expect(guide).toContain(label);
    expect(guide).toContain("Library → Open a sample");
    expect(sampleIndex().body.textContent).toContain("Save and open");
    expect(sampleIndex().body.textContent).not.toContain("Save to Library");
    expect(sampleIndex().body.textContent).toContain("Download editable backup");
    expect(sampleIndex().body.textContent).toContain("Import library");
  });
  it("connects the generator to both editors, the photo guide and editable print examples", () => {
    const page = parseHtml(read(`public${generator}index.html`));
    const quickStart = parseHtml(read("public/quick-start/index.html"));
    for (const guide of [quickStart, sampleIndex()]) {
      expect(guide.querySelector(`nav a[href='${generator}']`)).not.toBeNull();
    }
    for (const region of [".actions", ".workflows", "footer"]) {
      const editorLinks = page.querySelectorAll(`${region} a[href$="#editor"]`);
      expect([...editorLinks].map(link => link.getAttribute("href"))).toEqual(["/#editor", "/bin#editor"]);
    }
    for (const route of ["/quick-start/", "/samples/"]) {
      expect(page.querySelector(`main a[href='${route}']`)).not.toBeNull();
    }
    const examples = page.querySelectorAll<HTMLAnchorElement>(".gallery a");
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) {
      const route = example.getAttribute("href")!;
      const sample = parseHtml(built.get(`${route.slice(1)}index.html`)!);
      expect(sample.querySelector("a.open-sample")).not.toBeNull();
    }
    for (const image of page.querySelectorAll<HTMLImageElement>("main img")) {
      const src = image.getAttribute("src");
      expect(src?.startsWith(generator)).toBe(true);
      expect(existsSync(resolve(clientRoot, `public${src}`))).toBe(true);
      expect(image.alt).toBeTruthy();
    }
  });

  it("connects the illustrated Wolfbox walkthrough to Trace and the catalog project and print files", () => {
    const guide = parseHtml(read("public/quick-start/index.html"));
    const route = "/samples/wolfbox-mf70-airduster-kit/";
    const sample = parseHtml(built.get(`${route.slice(1)}index.html`)!);
    expect(sample.querySelector('main a[href="/quick-start/"]')).not.toBeNull();
    expect(guide.querySelector('main a[href="/#editor"]')).not.toBeNull();
    expect(guide.querySelector(`main a[href="${route}"]`)).not.toBeNull();
    const links = sample.querySelectorAll("main .links a");
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(guide.querySelector(`#design a[href="${link.getAttribute("href")}"]`)).not.toBeNull();
    }
    const steps = guide.querySelectorAll("main .steps section");
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      const src = step.querySelector("figure img")?.getAttribute("src");
      expect(src).toBeTruthy();
      expect(step.querySelector("figure a")?.getAttribute("href")).toBe(src);
    }
    for (const image of guide.querySelectorAll<HTMLImageElement>("main img")) {
      expect(image.alt).toBeTruthy();
      expect(existsSync(resolve(clientRoot, "public/quick-start", image.getAttribute("src")!))).toBe(true);
    }
    expect(guide.querySelector("#fit img")?.getAttribute("src")).toBe("fit-test.webp");
    const settings = guide.querySelector("#fit figcaption a")?.getAttribute("href");
    expect(settings).toBe("fit.webp");
    expect(existsSync(resolve(clientRoot, "public/quick-start", settings!))).toBe(true);
    const fit = guide.querySelector("#fit")?.textContent;
    for (const label of ["Surface fit test", "Tool outlines", "0.6–0.8 mm", "100% scale"]) expect(fit).toContain(label);
  });

  it("connects the hollow-bin guide to both editable projects and their exact catalog downloads", () => {
    const page = parseHtml(read(`public${compartments}index.html`));
    const colors = page.querySelector('img[src="rim.webp"]')?.closest("section");
    for (const label of ["Stacking rim top", "Color thickness", "Match divider tops to rim color", "Multicolor", "Separate parts"]) {
      expect(colors?.textContent).toContain(label);
    }
    const landing = parseHtml(read(`public${generator}index.html`));
    for (const source of [landing, sampleIndex()]) {
      expect(source.querySelector(`main a[href="${compartments}"]`)).not.toBeNull();
    }
    for (const image of page.querySelectorAll<HTMLImageElement>("main img")) {
      expect(image.alt).toBeTruthy();
      expect(existsSync(resolve(clientRoot, `public${compartments}`, image.getAttribute("src")!))).toBe(true);
    }
    for (const slug of ["plain-bin", "six-compartment-bin"]) {
      const route = `/samples/${slug}/`;
      const detail = parseHtml(built.get(`samples/${slug}/index.html`)!);
      expect(detail.querySelector("figcaption")?.textContent).toContain("not print-tested");
      expect(detail.querySelector(`a[href="${compartments}"]`)).not.toBeNull();
      for (const href of [route, `/bin?sample=pocketry-sample-${slug}`, `${rawSamples}${slug}/${slug}.3mf`]) {
        expect(page.querySelector(`#designs a[href="${href}"]`)).not.toBeNull();
      }
    }
  });

  it.each(Object.entries(guideTitles))("serves indexable guide content and editor links at %s", (route, title) => {
    const guide = parseHtml(built.get(`${route.slice(1)}index.html`) ?? read(`public${route}index.html`));
    expect(guide.title).toBe(title);
    expect(guide.querySelector('header .brand[href="/"]')?.textContent).toBe("Pocketry.xyz");
    expect(guide.querySelector('footer a[href="/about#privacy"]')?.textContent).toBe("Privacy policy");
    expect(guide.querySelectorAll("main h1")).toHaveLength(1);
    expect(guide.querySelector("main h1")?.textContent).toBeTruthy();
    const binHref = route === "/samples/" ? "/bin" : "/bin#editor";
    expect(guide.querySelector(`main a[href='${binHref}']`)).not.toBeNull();
    expect([...guide.querySelectorAll("script")].map(script => script.getAttribute("src")))
      .toEqual(route === "/samples/" ? ["/sample-search.js"] : []);
    expect(guide.querySelector("meta[name='description']")?.getAttribute("content"))
      .toContain(route === "/samples/" || route === compartments ? "free 3MF" : "tool photo");
    expect(guide.querySelector("link[rel='canonical']")?.getAttribute("href")).toBe(`${site}${route}`);
    expect(parseHtml(read("index.html")).querySelector(`main a[href='${route}']`)).not.toBeNull();
    expect(read("public/llms.txt")).toContain(`](${site}${route})`);
  });

  it("advertises the homepage, guides, and every sample detail page in the sitemap", () => {
    const sitemap = new DOMParser().parseFromString(built.get("sitemap.xml")!, "application/xml");
    expect(sitemap.documentElement.namespaceURI).toBe("http://www.sitemaps.org/schemas/sitemap/0.9");
    expect([...sitemap.querySelectorAll("url > loc")].map((loc) => loc.textContent)).toEqual(
      ["/", ...guides, ...sampleLibrary.projects.map(project => sampleRoute(project.id))].map(route => `${site}${route}`),
    );
    expect(read("public/robots.txt")).toContain(`Sitemap: ${site}/sitemap.xml`);
  });

  it("links every sample and variant to the same editor and downloads on the list and detail pages", () => {
    const index = sampleIndex();
    const rows = [...index.querySelectorAll(".sample-list > li")];
    expect(rows).toHaveLength(sampleLibrary.projects.length);
    expect(index.querySelector("#ultim8-accessory-bin .size")?.textContent).toBe("7 × 6 × 6u");
    expect(index.querySelector("#ryobi-cutter .size")?.textContent).toContain("251.5 × 125.5 mm");
    expect(index.querySelector("#plain-bin .size")?.textContent).toContain("unprinted");
    const names = new Map(sampleLibrary.projects.map((project) => [project.id, project.name]));
    for (const { directory, project, model, variants = [] } of sampleManifest.samples) {
      for (const design of [{ project, model }, ...variants]) {
        const slug = design.project.file.replace(/\.pocketry\.json$/, "");
        const row = index.getElementById(slug);
        const id = `pocketry-sample-${slug}`;
        const route = sampleRoute(id);
        expect(row?.querySelector("h3 > a")?.getAttribute("href")).toBe(route);
        expect(row?.querySelector("h3")?.textContent).toBe(names.get(id));
        const details = row?.querySelector("a.design-link");
        expect(details?.textContent).toBe("Design details");
        expect(details?.getAttribute("href")).toBe(route);
        expect(details?.getAttribute("aria-label")).toContain(names.get(id));
        const detail = parseHtml(built.get(`${route.slice(1)}index.html`)!);
        expect(detail.querySelector('header .brand[href="/"]')?.textContent).toBe("Pocketry.xyz");
        expect(detail.querySelector('footer a[href="/about#privacy"]')?.textContent).toBe("Privacy policy");
        expect(detail.querySelector("h1")?.textContent).toBe(names.get(id));
        expect(detail.querySelector("link[rel='canonical']")?.getAttribute("href")).toBe(`${site}${route}`);
        expect(detail.querySelector("script")).toBeNull();
        const detailImages = [...detail.querySelectorAll("figure img")].map(img => img.getAttribute("src")!);
        const [preview] = detailImages;
        expect(preview).toMatch(new RegExp(`^${rawSamples}${directory}/`));
        for (const src of detailImages) {
          expect(existsSync(resolve(clientRoot, "../samples", decodeURI(src.slice(rawSamples.length))))).toBe(true);
        }
        expect([...row!.querySelectorAll(".thumbnail img")].map(img => img.getAttribute("src"))).toEqual([preview]);
        if (design.project !== project) expect(preview).toMatch(/-layout\.svg$/);
        if (slug === "ryobi-cutter") {
          expect(detailImages).toContain(`${rawSamples}${directory}/photos/printed-bin-pocket.jpg`);
          expect(detailImages).toContain(`${rawSamples}${directory}/Ryobi-FVC51-pocket-fit-check.png`);
          const check = "Ryobi-FVC51-pocket-fit-check.stl";
          expect(existsSync(resolve(clientRoot, "../samples", directory, check))).toBe(true);
          expect(detail.querySelector('a[href$=".stl"]')?.getAttribute("href")).toBe(`${rawSamples}${directory}/${check}`);
          expect(detail.querySelector('a[rel="sponsored"]')?.getAttribute("href")).toBe("https://link.amazon/B01EYlOqa");
          expect(detail.querySelector("main")?.textContent).toContain("we haven’t verified the fit");
          expect(detail.querySelector("main")?.textContent).toContain("Two-level pocket with 14 mm and 55 mm depths");
        }
        const expected = [design.project, design.model].map(({ file }) => {
          expect(existsSync(resolve(clientRoot, "../samples", directory, file))).toBe(true);
          return `${rawSamples}${directory}/${file}`;
        });
        for (const container of [row!, detail.querySelector("main")!]) {
          const links = [...container.querySelectorAll(".links a")];
          expect(links.map(link => link.getAttribute("href"))).toEqual([`/bin?sample=${id}`, ...expected]);
          expect(links[0].textContent).toBe("Open in Pocketry");
          expect(links[0].querySelector('svg[aria-hidden="true"]')).not.toBeNull();
          expect(links[0].getAttribute("aria-label")).toContain(names.get(id));
        }
      }
    }
  });

  it("keeps gallery previews compact and labels separated even without the current stylesheet", () => {
    const index = sampleIndex();
    const stylesheet = `link[rel="stylesheet"][href="/guides.css?v=${version}"]`;
    expect(index.querySelector(stylesheet)).not.toBeNull();
    const detail = parseHtml(built.get("samples/ryobi-cutter/index.html")!);
    expect(detail.querySelector(stylesheet)).not.toBeNull();
    const previews = index.querySelectorAll<HTMLImageElement>("a.footprint-card img");
    expect(previews.length).toBeGreaterThan(0);
    for (const preview of previews) {
      expect(preview.getAttribute("width")).toBe("60");
      expect(preview.getAttribute("height")).toBe("40");
      expect(preview.closest("a")?.querySelector("strong + br")).not.toBeNull();
    }
    expect(detail.querySelector("#footprint img")?.getAttribute("width")).toBe("336");
  });

  it("shares each grid diagram between its card and detail page and labels flat bases separately", () => {
    const index = sampleIndex();
    for (const { id, doc } of sampleLibrary.projects) {
      const route = sampleRoute(id);
      const card = index.querySelector(`#${id.slice("pocketry-sample-".length)} .footprint-card`)!;
      const detail = parseHtml(built.get(route.slice(1) + "index.html")!);
      expect(card.previousElementSibling?.classList.contains("thumbnail")).toBe(true);
      const src = route + "footprint.svg";
      const svg = built.get(src.slice(1));
      if (doc.spec.flatBottom || doc.spec.pegBottom) {
        expect(card.textContent).toContain("No Gridfinity feet");
        expect(card.getAttribute("href")).toBeNull();
        expect(detail.querySelector("#footprint")).toBeNull();
        expect(svg).toBeUndefined();
        continue;
      }
      expect(card.getAttribute("href")).toBe(route + "#footprint");
      expect(card.querySelector("img")?.getAttribute("src")).toBe(src);
      expect(detail.querySelector(".hero.design + #footprint a")?.getAttribute("href")).toBe(src);
      expect(detail.querySelector(".hero.design .sample-preview img")).not.toBeNull();
      const image = detail.querySelector<HTMLImageElement>("#footprint img");
      expect(image?.getAttribute("src")).toBe(src);
      expect(image?.alt).toContain(doc.spec.gridPitch + "-pitch");
      const diagram = new DOMParser().parseFromString(svg!, "image/svg+xml");
      expect(diagram.documentElement.localName).toBe("svg");
      expect(diagram.querySelector("title")?.textContent).toBe(image?.alt);
    }
    expect(index.querySelector("#horl-3-v1-flat .footprint-card")?.textContent).toContain("293.5 × 104.5 mm");
    expect(index.querySelector("#horl-3-v1-gridfinity .footprint-card")?.textContent).toContain("7 × 2.5 cells");
  });

  it("shows a full spare cell on all sides, with the half row and custom gap in top view", () => {
    const svg = (slug: string) => new DOMParser().parseFromString(built.get(`samples/${slug}/footprint.svg`)!, "image/svg+xml");
    const horl = svg("horl-3-v1-gridfinity");
    expect(horl.documentElement.getAttribute("viewBox")).toBe("0 0 378 210");
    expect(horl.querySelectorAll("g rect")).toHaveLength(70);
    const ryobi = svg("ryobi-cutter");
    expect(ryobi.documentElement.getAttribute("viewBox")).toBe("0 0 336 210");
    const cells = [...ryobi.querySelectorAll("g rect")].map(foot =>
      [Math.floor(Number(foot.getAttribute("x")) / 42), Math.floor(Number(foot.getAttribute("y")) / 42)]);
    expect(cells).toHaveLength(15);
    expect(cells.filter(([, y]) => y === 3).map(([x]) => x)).toEqual([1, 2, 3]);
    const gap = "In the bottom row, the 3 rightmost cells are open.";
    const page = parseHtml(built.get("samples/ryobi-cutter/index.html")!);
    expect(ryobi.querySelector("title")?.textContent).toContain(gap);
    expect(sampleIndex().querySelector("#ryobi-cutter .footprint-card")?.getAttribute("aria-label")).toContain(gap);
    expect(page.querySelector("#footprint a")?.getAttribute("aria-label")).toContain(gap);
    expect(page.querySelector("#footprint img")?.getAttribute("alt")).toContain(gap);
    expect(horl.querySelector("title")?.textContent).not.toContain("open");
  });

  it("describes separate gaps from the top left in the footprint's own pitch", () => {
    const spec = parseBinSpec({
      gridX: 5, gridY: 3, heightUnits: 3, gridPitch: "half",
      footprint: { kind: "custom", cells: [
        { x: 1, y: 2 }, { x: 4, y: 2 },
        { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 },
        { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 },
      ] },
    });
    const { description } = sampleFootprint(spec)!;
    expect(description).toContain("In the top row, the leftmost 21 mm cell is open.");
    expect(description).toContain("In the top row, 21 mm cells 3 through 4 from the left are open.");
    expect(description).toContain("In row 2 from the top, the leftmost 21 mm cell is open.");
    expect(description).not.toContain("bottom row");
  });

  it("frames quarter-pitch designs with partial cells on both axes", () => {
    const spec = parseBinSpec({ gridX: 9, gridY: 5, heightUnits: 3, gridPitch: "quarter" });
    const grid = sampleFootprint(spec)!;
    expect(grid.span).toBe("2.25 × 1.25 cells");
    expect(grid.pitch).toBe(10.5);
    const svg = new DOMParser().parseFromString(grid.svg, "image/svg+xml");
    expect(svg.documentElement.getAttribute("viewBox")).toBe("0 0 210 168");
    const feet = svg.querySelectorAll("g rect");
    expect(feet).toHaveLength(45);
    expect(Number(feet[0].getAttribute("width"))).toBeCloseTo(4.1);
    expect(Number(feet[1].getAttribute("x")) - Number(feet[0].getAttribute("x"))).toBeCloseTo(10.5);
  });

  it("keeps the stapler removal warning in sync before the gallery and detail downloads", () => {
    const { description, printAdvice } = sampleCatalog.stapler;
    expect(description).toContain("difficult to lift out");
    expect(description).toContain("lowering the solid fill height or adding a second finger opening");
    expect(printAdvice).toContain("Keep fixed pocket depths");
    const card = sampleIndex().getElementById("stapler")!;
    const page = parseHtml(built.get("samples/stapler/index.html")!);
    expect(sampleIndex().querySelector("#plain-bin .print-warning")).toBeNull();
    expect(card.querySelector(".print-warning a")?.getAttribute("href")).toBe("/samples/stapler/");
    for (const container of [card, page]) {
      expect(container.querySelector(".print-warning p")?.textContent).toBe(description);
      expect(container.querySelector(".print-warning + .links .open-sample")).not.toBeNull();
    }
    expect(page.querySelector(".print-warning p:last-child")?.textContent).toBe(printAdvice);
    expect(page.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(description);
  });

  it("links the HORL 3 render to the editable V2 sample and describes the separate lid", () => {
    const page = parseHtml(built.get("samples/horl-3/index.html")!);
    expect(sampleIndex().querySelector("#horl-3 .size")?.textContent).toContain("unprinted");
    expect(page.querySelector("figcaption")?.textContent).toContain("3D render");
    expect(page.querySelector("main")?.textContent).toContain("optional lid separately");
    for (const file of ["horl-3-lid-fit-strip.stl", "horl-3-lid.stl"]) {
      expect(page.querySelector(`a[href="${rawSamples}horl-3/${file}"]`)?.textContent).toContain("STL");
      expect(read("../samples/horl-3/README.md")).toContain(`](${file})`);
    }
    expect(page.querySelector('a[rel="license"]')?.getAttribute("href")).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(page.querySelector('a[rel="license"]')?.textContent).toBe("CC BY-SA 4.0");
    for (const view of [sampleIndex().querySelector("#horl-3"), page.querySelector("main")]) {
      expect(view?.textContent).toContain("Physical print testing is pending");
    }
    expect(page.querySelector("main")?.textContent).toContain("zero nominal interference");
    expect(page.querySelector("main")?.textContent).toContain("40 mm body height");
    expect(page.querySelector(`a[href="${rawSamples}horl-3/horl-3-lid.3mf"]`)?.textContent).toContain("3MF");
    for (const image of ["lid-on.webp", "lid-lifted.webp"]) {
      expect(page.querySelector(`img[src$="/horl-3/${image}"]`)?.getAttribute("alt")).toContain("lid");
    }
    expect(page.querySelector(".open-sample")?.getAttribute("href")).toBe("/bin?sample=pocketry-sample-horl-3");
    expect(built.get("sitemap.xml")).toContain("https://pocketry.xyz/samples/horl-3/");
  });

  it("links the ULTIM8™ organizer to the same manufacturer page on GitHub and in the catalog", () => {
    const url = "https://www.whambamsystems.com/products/ultim8-jig-deluxe-kit-pre-order";
    const slug = "ultim8-accessory-bin";
    const page = parseHtml(built.get(`samples/${slug}/index.html`)!);
    expect(page.querySelector("h1")?.textContent).toContain("ULTIM8™ JIG");
    const link = page.querySelector(`a[href="${url}"]`);
    expect(link?.textContent).toContain("ULTIM8™ JIG Deluxe Kit");
    for (const path of ["README.md", `${slug}/README.md`]) {
      expect(read(`../samples/${path}`)).toContain(`](${url})`);
    }
  });

  it("shows each recorded Amazon product with its disclosure on the matching sample page", () => {
    for (const [slug, entry] of Object.entries(sampleCatalog)) {
      const page = parseHtml(built.get(`samples/${slug}/index.html`)!);
      const links = [...page.querySelectorAll("a[rel~='sponsored']")];
      if (!("amazonProduct" in entry)) {
        expect(links).toHaveLength(0);
        continue;
      }
      expect(links).toHaveLength(1);
      const [link] = links;
      expect(link.getAttribute("href")).toBe(`https://link.amazon/${entry.amazonProduct.shortLinkId}`);
      expect(link.textContent).toContain(entry.amazonProduct.name);
      expect(link.parentElement?.textContent).toContain("As an Amazon Associate I earn from qualifying purchases.");
      expect(link.parentElement?.textContent).toContain("support maintenance and development of Pocketry.xyz");
    }
  });

  it("links the photographed Wiha revision alongside the current sample downloads", () => {
    for (const sample of sampleManifest.samples.filter(sample => sample.directory.startsWith("wiha-"))) {
      const page = parseHtml(built.get(`samples/${sample.directory}/index.html`)!);
      const original = [...page.querySelectorAll("p")].find(p => p.textContent?.includes("Rev 1 (shown in the photos)"));
      const expected = [".pocketry.json", ".3mf"].map(extension =>
        `${rawSamples}${sample.directory}/rev-1/${sample.directory}${extension}`);
      expect([...(original?.querySelectorAll("a") ?? [])].map(link => link.getAttribute("href"))).toEqual(expected);
    }
  });

  it("preserves angle brackets and entity spellings as text in photo captions", () => {
    const root = mkdtempSync(resolve(tmpdir(), "pocketry-catalog-"));
    try {
      const samples = resolve(root, "samples");
      mkdirSync(samples);
      const slug = "craftsman-tape-measure";
      const projects = sampleLibrary.projects.filter(project => project.id === `pocketry-sample-${slug}`);
      const assets = sampleManifest.samples.filter(sample => sample.directory === slug);
      const caption = 'Belt clip < 22 mm & "handle" details, labeled &lt;rear&gt;';
      const file = "photos/tape-measure-clip.jpg";
      writeFileSync(resolve(samples, "pocketry-sample-library.json"), JSON.stringify({ projects }));
      writeFileSync(resolve(samples, "source-files.json"), JSON.stringify({ samples: assets }));
      writeFileSync(resolve(samples, "catalog.json"), JSON.stringify({
        [slug]: {
          description: "A tape measure bin",
          tools: ["Tape measure"],
          features: ["Belt clip relief"],
          detailPhotos: [{ file, caption }],
        },
      }));

      const html = buildPublicSampleFiles(root).get(`samples/${slug}/index.html`)!;
      expect(html).toContain("<figcaption>Belt clip &lt; 22 mm &amp; &quot;handle&quot; details, labeled &amp;lt;rear&amp;gt;</figcaption>");
      const photo = parseHtml(html).querySelector(`figure img[src$="${file}"]`);
      expect(photo?.nextElementSibling?.textContent).toBe(caption);
      expect(photo?.nextElementSibling?.childElementCount).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds model numbers and multi-tool matches, and restores the complete list when cleared", () => {
    const index = sampleIndex();
    new Function("document", read("public/sample-search.js"))(index);
    const input = index.querySelector<HTMLInputElement>("#sample-query")!;
    const visible = () => [...index.querySelectorAll(".sample-list > li:not([hidden])")].map(row => row.id);
    function search(value: string) {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      return visible();
    }
    expect(search("ULTIM8 JIG")).toEqual(["ultim8-accessory-bin"]);
    expect(search("HORL half-pitch")).toEqual(["horl-3-v1-gridfinity"]);
    expect(search("wiha PH1 60mm")).toEqual(["wiha-60mm-drivers"]);
    expect(search("Wiha 26199")).toEqual(["wiha-40mm-drivers", "wiha-50mm-drivers", "wiha-60mm-drivers"]);
    expect(search("Wiha 26192")).toEqual(["wiha-drivers"]);
    expect(search("bessey d-bkwh")).toEqual(["bessey-utility-knife", "bessey-gerber"]);
    expect(search("mold line remover")).toEqual(["mouldline-remover"]);
    expect(search("multi-level pocket")).toEqual(["ryobi-cutter", "stapler"]);
    expect(search("plain bin")).toEqual(["plain-bin"]);
    expect(search("screw scoops")).toEqual(["six-compartment-bin"]);
    expect(search("no such tool")).toEqual([]);
    expect(index.querySelector("[role='status']")?.textContent).toContain("No sample designs match");
    expect(search("")).toHaveLength(sampleLibrary.projects.length);
  });
});
