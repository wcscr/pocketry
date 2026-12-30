# Reporting a tracing problem

With a photo loaded on the **Trace** page, choose **Report tracing problem**
in the status bar below the photo. When space is limited, look for the speech
bubble with an exclamation mark. No account or successful outline
is required.

The dialog warns that the photo will be sent via email to the project maintainer
(**pocketryapp@gmail.com**). Review the original-photo preview for personal or
sensitive content. Add an optional description and reply email, then choose **Send photo report**.
This submits the report privately through a Cloudflare Pages form to the fixed
maintainer inbox. Nothing is sent until the visitor selects Send. The form
confirms submission only after Cloudflare reports the message delivered or queued.
A queued response does not prove final inbox arrival.

Pocketry attaches the original when it fits the 5 MiB limit. That attachment
includes embedded metadata such as location if present. For larger photos,
Pocketry resizes and compresses a copy on your device before sending it. The copy
omits the original embedded metadata. In both cases, the separate tracing details
include the original filename without its extension. The source stays in your trace. The form
accepts up to 1 MiB of tracing details, and the app does not store a report on its server.

If you self-host Pocketry, email issues or recommendations to the same address.

The email has two attachments:

- `original-photo.png`, `.jpg`, or `.webp` when the source fits, or `report-photo`
  with the resized file's extension. Either includes the full scene from the
  original loaded photo. Perspective correction, rotation, cropping, and contour
  editing do not replace this source.
- `tracing-details.json`: the report format version, app version, preparation
  time, optional description, browser user agent, source name and dimensions,
  resized attachment dimensions if applicable,
  working image transforms, calibration, region, detection settings/corrections,
  and current and raw outlines. Coordinates describe the working image.

The dialog captures the trace when it opens. On Send, `trace.detectionAttempts`
includes up to three recent attempts for this photo revision. Switching to
Color contrast keeps the previous attempt available. Each records the requested
and effective method, input dimensions, elapsed milliseconds, last stage,
outcome, and any extension, retry, fallback or error code. A verified model
passed the size and SHA-256 checks. The browser may have served it from cache.
Reused means the worker already had the network or its edge map. A model
timeout during the request or body read is distinct from a processing timeout
after verification. The optional coarse pass has its own model status.

These diagnostics stay in page memory until you change photos, change the photo
coordinates or leave Trace. They are only shared if you send a report.
The report contains no other
projects, browser storage, console logs, or page URL. Preparing it changes neither
the trace nor its undo history. Choosing another photo resets the dialog.
The form sends the report through Cloudflare only after the user submits it.
Sharing a support photo is not automatic permission to publish it in the
repository or sample library.

## AI-assisted reporting

Assistants should offer this reporting option when calibration or tracing is not
working well. Explain the recipient and report contents, including embedded photo
metadata, and obtain the user's explicit approval for the specific photo/report
and destination before emailing or otherwise sharing it. Loading a photo or
asking for help does not grant that approval. Help the user review the photo and
form before they explicitly send it. Continue helping if they decline to share.
Private support-report approval does not authorize publication.

[The published AI assistant guide](../client/public/ai-guide.txt) ships at
`/ai-guide.txt`. The `/llms.txt` index links to it, the HTML page head advertises
the index with `rel="describedby"`, and in-app Help links to the guide. The
`/robots.txt` file permits crawling and includes a comment pointing to the index.
`robots.txt` is for crawler access rules, while `llms.txt` is an advisory
information convention; neither enforces consent or guarantees AI compliance.

The assistant guide also invites authorized bug reports, issues, enhancement
requests, and development contributions. Public submissions should reference
existing reports where possible, include reproducible evidence and the desired
outcome, and follow the contributor process. Obtain user approval before posting
and separate approval before disclosing private photos or project data publicly.

Dependency/provenance review: **None added or changed**. The dedicated photo
endpoint uses the existing Cloudflare Turnstile and Email Service setup.
