# Decision 0051: Rendered Views For Markdown And HTML Files

## Status

Accepted

## Context

Reviewers increasingly read plans and docs that agents write as Markdown files and as
self-contained HTML files. A raw diff of such a file shows its markup, not the
document, and it is hard to read on a phone.

Until now every diff surface rendered file content only as text, and the docs
promised that file content stays inert.

## Decision

1. Files whose path ends in `.md`, `.markdown`, `.html` or `.htm` (ignoring letter
   case) can be shown rendered. The raw diff stays the default.
2. Markdown renders the new side, or the old side of a deleted file, as React elements
   built from the mdast syntax tree. No HTML string is injected anywhere. Raw HTML
   inside Markdown shows as text. Images show as `[image: <alt>]`, or `[image]`
   without alt text, and are never loaded. Links whose URL starts with `http:`,
   `https:` or `mailto:` show as link-styled text with the URL in a tooltip; no link
   navigates. The view shows the finished document, not a diff: in a changed file, a
   bar in the addition colour marks each block that holds an added line, and removed
   text is not shown. New and deleted files have no marks, because every block would
   carry one.
3. HTML renders the same side as a static page inside a frame with an empty
   `sandbox` attribute and `srcdoc`. The frame document starts with the policy
   `default-src 'none'; style-src 'unsafe-inline'; img-src data:`. Inline styles and
   `data:` images work. Scripts, remote resources, relative resources and forms do
   not, and the frame makes no HTTP request. Links inside the frame cannot navigate:
   the host policy has `frame-src 'none'`, and CSS also makes most links
   unclickable. HTML files get no change marks.
4. The HTML rendered view is read-only. Line comments on an HTML file are written in
   the raw diff; file comments stay available.
5. On the phone, a tap on a Markdown block selects it, and Comment starts a comment on
   that block's source lines through the existing line comment messages. The blocks of
   a deleted file take no comment. The desktop rendered pane is read-only in this
   version.
6. A toggle button shows only for matching files: in the phone diff header and
   rail, and in the desktop diff toolbar. The desktop also has the menu item View →
   Toggle Rendered View.
7. Each device has one "all matching files" setting, off by default. It is not
   synced, and the companion protocol does not change.
8. The feature is free. It is not part of Difftray Pro.
9. The phone ships first. The desktop follows without any protocol coupling.
10. The UI states the limits quietly: the accessibility hint of the phone's header and
    split-toolbar "Show rendered view" button is "Shows a static preview without
    scripts or linked files.", the phone shows the notice "Static preview: scripts and
    linked files are not loaded." above an HTML frame until the user dismisses it once
    on that device, and the desktop button's tooltip is "Show rendered view (static:
    no scripts or linked files)". No warning banner exists.
11. The phone diff-surface bundle gets a Content Security Policy that allows only its
    one inline module script, by a SHA-256 hash computed at build time. The desktop
    renderer policy gains `frame-src 'none'`.
12. The shared code lives in `packages/rendered-view`. Its stylesheet is plain CSS
    shared by both hosts, a recorded exception to the CSS Modules rule.

## Consequences

- The security stance changes from "all file content renders as text" to "file
  content renders as text, as React elements without injected HTML, or as static
  HTML inside a sealed frame".
- A complex HTML page that needs scripts, web fonts or linked stylesheets does not
  look as it does in a browser.
- The Markdown view does not show what was removed, and an edit that only deletes
  lines leaves no mark. The reviewer reads, and comments on, removed lines in the raw
  diff. Showing removed blocks inline was tried first: the old and new text mixed
  together made the document hard to read, which is what the view is for.
- No size limit exists below the 2 MB snapshot limit, so very large or pathological
  Markdown renders slowly: in Node, parsing 50,000 list items took 1.6 s and 20,000
  nested brackets took 2.3 s, and a phone is slower.
- Files over the 2 MB snapshot limit have no rendered view.
- A comment on an unchanged Markdown line is stored and reported. When that line lies
  in collapsed context, the raw diff shows the comment only after the reviewer
  expands the lines around it.
- The Markdown parser adds three runtime dependencies to the phone bundle and the
  desktop renderer: with the view code, about 91 KB minified (26 KB gzip). The
  desktop loads it lazily, the first time a file is shown rendered, so it stays out
  of the renderer's startup bundle.
- Markdown nested deeper than 64 levels renders as plain text, and when the parser
  runs out of stack (for example on thousands of nested blockquote markers) the file
  shows its source as one code block.
