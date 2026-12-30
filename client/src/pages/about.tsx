import { ExternalLink, Github, Scale } from "lucide-react";
import { useEffect, useRef } from "react";
import { TRACE_REPORT_SEND_PHOTO_MAX_MIB } from "@shared/trace-photo-report-schema";
import { FEEDBACK_EMAIL } from "@/lib/feedback-contact";
import { version } from "../../../package.json";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const SOURCE_URL = "https://github.com/wcscr/pocketry";

interface RelatedProject {
  name: string;
  description: string;
  badge: string;
  url: string;
}

const OPEN_SOURCE_PROJECTS: readonly RelatedProject[] = [
  {
    name: "Cullenect Labels",
    description: "Swappable label system whose v2 retaining profile Pocketry adapts for snap-in labels.",
    badge: "MIT",
    url: "https://github.com/CullenJWebb/Cullenect-Labels",
  },
  {
    name: "GFLabel",
    description: "Printable labels and the source of Pocketry’s bundled nut, bolt, washer, and drive symbols.",
    badge: "BSD-3-Clause",
    url: "https://github.com/ndevenish/gflabel",
  },
  {
    name: "Gridfinity Rebuilt OpenSCAD",
    description:
      "Parametric OpenSCAD bins and the upstream geometry foundation directly adapted by Pocketry.",
    badge: "MIT",
    url: "https://github.com/kennetek/gridfinity-rebuilt-openscad",
  },
  {
    name: "Gridfinity Extended",
    description:
      "OpenSCAD toolkit by ostat. Arucious adapted its notched stacking rim and side-entry magnet geometry for Pocketry. The rim uses pad geometry by Jamie (vector76).",
    badge: "GPL-3.0-only",
    url: "https://github.com/ostat/gridfinity_extended_openscad",
  },
  {
    name: "Gridfinity Layout Tool",
    description:
      "Plan complete drawers in the browser, then generate bins, baseplates, and an optimized print list.",
    badge: "AGPL-3.0",
    url: "https://github.com/andymai/gridfinity-layout-tool",
  },
  {
    name: "Outline App",
    description:
      "An image-based outline editor and Gridfinity box creator with contour, text, and primitive editing.",
    badge: "AGPL-3.0",
    url: "https://github.com/georgslazdans/outline-app",
  },
  {
    name: "Tracefinity",
    description:
      "A self-hostable photo-to-bin workflow with automatic tool tracing, a reusable tool library, and STL, 3MF, and SVG export.",
    badge: "MIT",
    url: "https://github.com/tracefinity/tracefinity",
  },
  {
    name: "Gridfinity Rebase",
    description:
      "Replace the bases in downloaded Gridfinity STLs with your preferred magnet-hole and attachment setup directly in the browser.",
    badge: "GPL-3.0",
    url: "https://gridfinity.tools/rebase",
  },
  {
    name: "GridFlock",
    description:
      "Generate large Gridfinity baseplates that split into printable sections and reconnect with open puzzle-style joints.",
    badge: "MIT / CC-BY",
    url: "https://github.com/yawkat/GridFlock",
  },
] as const;

const CLOSED_OR_FREEMIUM_TOOLS: readonly RelatedProject[] = [
  {
    name: "Form Fit Print",
    description:
      "Create Gridfinity bins, boxes, trays, and stands around uploaded 3D models with pockets designed for straight lift-out.",
    badge: "Hosted generator",
    url: "https://formfitprint.com/",
  },
  {
    name: "Perplexing Labs Gridfinity Generator",
    description:
      "A hosted interface for configuring bins, baseplates, lids, labels, and other models from several Gridfinity projects.",
    badge: "Hosted generator",
    url: "https://gridfinity.perplexinglabs.com/",
  },
  {
    name: "ToolTrace.ai",
    description:
      "A hosted photo-to-outline service for making custom Gridfinity trays, foam inserts, and shadow-board layouts.",
    badge: "Commercial service",
    url: "https://www.tooltrace.ai",
  },
  {
    name: "Systemax DIY",
    description:
      "Photograph tools, build a reusable tool library and drawer layout, then order the resulting Gridfinity organizers or export production files.",
    badge: "Commercial service",
    url: "https://www.systemax.no/diy",
  },
] as const;

function ProjectGrid({ projects }: { projects: readonly RelatedProject[] }): JSX.Element {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {projects.map((project) => (
        <Card key={project.url} className="flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-3">
              <CardTitle className="text-lg leading-6">
                <a
                  href={project.url}
                  target="_blank"
                  rel="noreferrer"
                  className="group inline-flex items-start gap-1.5 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <span>{project.name}</span>
                  <ExternalLink
                    className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                    aria-hidden
                  />
                </a>
              </CardTitle>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {project.badge}
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-6 text-muted-foreground">
              {project.description}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Direct links from static pages can arrive before React mounts the anchor. */
function PrivacyPolicy(): JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (window.location.hash === "#privacy") {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView?.({ block: "start" });
    }
  }, []);

  return (
    <section aria-labelledby="privacy" className="max-w-3xl space-y-5 text-base leading-7 text-muted-foreground">
      <div className="space-y-1">
        <h2 id="privacy" ref={heading} tabIndex={-1}
          className="scroll-mt-6 text-2xl font-semibold tracking-tight text-foreground">
          Privacy policy
        </h2>
        <p className="text-sm">Pocketry.xyz · Sugarcreek Research, LLC · Updated December 30, 2026</p>
      </div>
      <div>
        <h3 className="font-semibold text-foreground">Your photos and projects</h3>
        <p>
          You can trace a photo, design a bin and export files without an account.
          Your browser does this work on your device. Pocketry stores drafts, projects and
          preferences in browser storage. You can also save projects in a folder you choose.
          Back up your work before clearing site data. Clearing it can erase browser projects
          and settings, but leaves files in your own folders intact.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-foreground">Cookies, hosting and analytics</h3>
        <p>
          Pocketry.xyz uses no advertising or analytics cookies. We use Cloudflare Web Analytics
          to count visits and measure page performance without cookies. Cloudflare processes
          requests, including IP addresses and browser information, to serve and protect
          Pocketry.xyz. Security checks may use cookies.{" "}
          <a className="underline underline-offset-4 hover:text-foreground" href="https://www.cloudflare.com/privacypolicy/">
            Cloudflare privacy policy
          </a>
        </p>
      </div>
      <div className="space-y-1">
        <h3 className="font-semibold text-foreground">Feedback and photo reports</h3>
        <p>
          Opening a feedback or photo report form starts a Cloudflare Turnstile spam check.
          When you send feedback, Cloudflare emails your message and optional reply address
          to the maintainer. We keep reports in the support inbox to investigate problems and respond.
        </p>
        <p>
          Tracing a photo does not upload it. If you choose <strong>Send photo report</strong>,
          we receive the full scene, tracing settings, outlines and browser diagnostics.
          Original photos up to {TRACE_REPORT_SEND_PHOTO_MAX_MIB} MiB
          can include location metadata. For larger photos, Pocketry sends a resized copy
          without the original embedded metadata. In both cases, the separate tracing
          details include the original filename without its extension.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-foreground">External sites and paid links</h3>
        <p>
          When you open a project from a URL, your browser contacts the file host.
          Some sample pages include paid links to Amazon. If you follow one, Amazon may
          use cookies to attribute purchases to Pocketry, and we may earn a commission.
          External sites have their own privacy policies. You can skip paid links or
          use your browser settings to block or clear cookies.
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-foreground">Questions and requests</h3>
        <p>
          To ask about your information or request access, correction or deletion of a report,
          email{" "}
          <a className="underline underline-offset-4 hover:text-foreground" href={`mailto:${FEEDBACK_EMAIL}`}>{FEEDBACK_EMAIL}</a>.
          If you use a self-hosted copy, check with its operator about hosting and data collection.
        </p>
      </div>
    </section>
  );
}

/** Project background, contributor credits, legal notices, and related tools. */
export default function About(): JSX.Element {
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6 lg:py-12">
        <section className="space-y-4">
          <div className="space-y-2">
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              About Pocketry
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="rounded-full bg-muted px-2.5 py-1 font-medium text-muted-foreground">
                Version {version}
              </span>
              <a href="#privacy" className="rounded-sm underline underline-offset-4 hover:text-primary">
                Privacy policy
              </a>
              <a
                href={`${SOURCE_URL}/blob/main/CHANGELOG.md`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Version history
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            </div>
            <p className="text-sm text-muted-foreground">
              Pocketry is developed by{" "}
              <a
                href="https://sugarcreekresearch.com"
                target="_blank"
                rel="noreferrer"
                className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Sugarcreek Research, LLC
              </a>
              .
            </p>
            <a
              href="/LICENSE.txt"
              target="_blank"
              rel="noreferrer"
              aria-label="Pocketry is fully open source under AGPL-3.0"
              className="inline-flex w-fit flex-wrap items-center gap-x-2 gap-y-1 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Github className="h-4 w-4" aria-hidden />
              Fully open source under
              <span className="font-mono text-xs">AGPL-3.0</span>
            </a>
            <p className="max-w-3xl text-base leading-7 text-muted-foreground">
              Pocketry turns tool photos into editable outlines, fit-check files,
              shadow-board layouts, and printable bins with Gridfinity or flat
              bottoms. Image processing, project storage, and model generation
              run locally in your browser.
            </p>
            <p className="max-w-3xl text-base leading-7 text-muted-foreground">
              Pocketry began in March 2025 as{" "}
              <a
                href="https://www.reddit.com/r/gridfinity/comments/1j801r8/tooltrace_svg_generator/"
                target="_blank"
                rel="noreferrer"
                className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                ToolTrace SVG Generator
              </a>
              {" "}and was renamed in August 2026.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a href={SOURCE_URL} target="_blank" rel="noreferrer">
                <Github aria-hidden />
                View source on GitHub
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href="/LICENSE.txt" target="_blank" rel="noreferrer">
                <Scale aria-hidden />
                Read the license
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href="/NOTICE.txt" target="_blank" rel="noreferrer">
                Read third-party notices
                <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
        </section>

        <section className="space-y-3" aria-labelledby="contributors-heading">
          <h2
            id="contributors-heading"
            className="text-2xl font-semibold tracking-tight"
          >
            Contributors
          </h2>
          <p className="max-w-3xl text-base leading-7 text-muted-foreground">
            Thank you to everyone who contributes to Pocketry.
          </p>
          <ul className="space-y-2 text-base leading-7 text-muted-foreground">
            <li>
              <a
                href="https://github.com/Arucious"
                target="_blank"
                rel="noreferrer"
                className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Arucious
              </a>
              {" "}ported the notched stacking lip and refined side-entry magnets from Gridfinity Extended to Pocketry.
              Earlier contributions include SVG pocket import, command-line SVG-to-bin planning and export,
              and recommendations and early design work for CLI and MCP access.
            </li>
          </ul>
        </section>

        <section className="space-y-3" aria-labelledby="about-gridfinity-heading">
          <h2
            id="about-gridfinity-heading"
            className="text-2xl font-semibold tracking-tight"
          >
            About Gridfinity
          </h2>
          <p className="max-w-3xl text-base leading-7 text-muted-foreground">
            Gridfinity is a modular, 3D-printable storage system created by{" "}
            <a
              href="https://www.youtube.com/c/ZackFreedman"
              target="_blank"
              rel="noreferrer"
              className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Zack Freedman
            </a>
            . Its bins and holders fit a shared baseplate grid, so you can
            rearrange and expand your storage as your collection grows. Pocketry
            builds on that system by turning tool photos into custom Gridfinity bins.
          </p>
          <p className="max-w-3xl text-base leading-7 text-muted-foreground">
            Pocketry also supports standalone flat-bottomed bins for use directly
            in a drawer or on a worktop, with no Gridfinity baseplate needed.
            Choose <strong>Bin → Construction → Base &amp; mounting → Bottom → Flat bottom</strong> for a smooth
            underside without a Gridfinity base. These designs can also serve as
            3D-printable positioning jigs for laser engraving and UV printing,
            including eufyMake setups.
          </p>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Watch Zack&apos;s{" "}
            <a
              href="https://www.youtube.com/watch?v=ra_9zU-mnl8"
              target="_blank"
              rel="noreferrer"
              className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              original Gridfinity introduction
            </a>{" "}
            and browse{" "}
            <a
              href="https://thangs.com/designer/ZackFreedman"
              target="_blank"
              rel="noreferrer"
              className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              his original designs on Thangs
            </a>
            .
          </p>
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">License</CardTitle>
              <CardDescription>GNU Affero General Public License</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
              <p>
                Pocketry&apos;s original work is distributed under
                AGPL-3.0 (version 3 only). The complete license text shipped with this build
                is the controlling document.
              </p>
              <p>
                Contributors retain their copyright and submit their work under
                AGPL-3.0. The CLA also permits Sugarcreek Research, LLC to offer
                other licenses, including proprietary versions, without royalties.
              </p>
              <p>
                Read the{" "}
                <a href={`${SOURCE_URL}/blob/main/CONTRIBUTING.md`} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">contribution guidelines</a>{" "}
                and{" "}
                <a href={`${SOURCE_URL}/blob/main/CLA.md`} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">CLA</a>{" "}
                for the submission process and licensing terms.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Attribution</CardTitle>
              <CardDescription>Open source makes Pocketry possible</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
              <p>
                Major bundled or adapted projects include OpenCV/OpenCV.js,
                manifold-3d, Gridfinity Rebuilt OpenSCAD, and shadcn/ui.
              </p>
              <p>
                Hardware symbols are adapted from{" "}
                <a href="https://github.com/ndevenish/gflabel" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">GFLabel</a>{" "}
                by Nicholas Devenish, under the{" "}
                <a href="/licenses/gflabel.txt" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">BSD-3-Clause license</a>.
              </p>
              <p>
                Snap-in label retaining geometry adapts{" "}
                <a href="https://github.com/CullenJWebb/Cullenect-Labels" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">Cullenect Labels v2</a>{" "}
                by Cullen J Webb under MIT; the full license is in{" "}
                <a href="/NOTICE.txt" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">NOTICE</a>.
              </p>
              <p>
                Slanted bin walls were inspired by the{" "}
                <a
                  href="https://github.com/cdslug/slanted-gridfinity"
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  slanted-gridfinity project
                </a>
                .
              </p>
              <p>
                The shipped NOTICE includes license texts for bundled npm
                packages, plus provenance and notices for adapted code and assets.
              </p>
            </CardContent>
          </Card>
        </section>

        <p className="flex items-center justify-center gap-2 text-center text-sm leading-6 text-muted-foreground">
          <span>
            Pocketry was developed with assistance from OpenAI Codex,{" "}
            <a
              href="https://claude.com/claude-code"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Anthropic Claude
            </a>
            , and{" "}
            <a
              href="https://gemini.google.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Google Gemini
            </a>.
          </span>
          <a
            href="https://openai.com/index/gpt-6-astra/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Read OpenAI's GPT-6 Astra announcement (opens in a new tab)"
            title="Read OpenAI's GPT-6 Astra announcement"
            className="shrink-0 rounded-md transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <img
              src="/codex-logo.png"
              alt=""
              aria-hidden="true"
              width={24}
              height={24}
              className="h-6 w-6"
            />
          </a>
        </p>

        <section className="space-y-7" aria-labelledby="related-projects-heading">
          <div className="space-y-1">
            <h2
              id="related-projects-heading"
              className="text-2xl font-semibold tracking-tight"
            >
              Complementary and alternative Gridfinity tools
            </h2>
            <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
              These projects and services complement Pocketry or provide
              alternatives to its photo-to-pocket workflow. They are grouped by
              whether their source is available under an open-source license.
            </p>
          </div>

          <section
            className="space-y-3"
            aria-labelledby="open-source-projects-heading"
          >
            <div>
              <h3
                id="open-source-projects-heading"
                className="text-xl font-semibold tracking-tight"
              >
                Open-source projects
              </h3>
              <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">
                Public source code is available under the license shown on each
                project.
              </p>
            </div>
            <ProjectGrid projects={OPEN_SOURCE_PROJECTS} />
          </section>

          <section
            className="space-y-3 border-t pt-6"
            aria-labelledby="closed-source-projects-heading"
          >
            <div>
              <h3
                id="closed-source-projects-heading"
                className="text-xl font-semibold tracking-tight"
              >
                Closed-source and freemium tools
              </h3>
              <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">
                These hosted or commercial services may be useful alternatives,
                but they are not presented as open-source projects.
              </p>
            </div>
            <ProjectGrid projects={CLOSED_OR_FREEMIUM_TOOLS} />
          </section>
        </section>

        <PrivacyPolicy />
      </div>
    </main>
  );
}
