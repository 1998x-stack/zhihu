# PDF rendering: typography, images, print settings

Output contract: each volume is `cover → clickable table of contents → articles`, one article per page break, images embedded in the file (no remote references).

## Formula images are never images

Zhihu inline math is an `<img>` pointing at `/equation?tex=…`, and that endpoint **403s without a session**. The print browser is cookieless by design, so those `<img>` tags are dead weight: they neither load nor fail loudly. Render the decoded `tex` as inline monospace instead — 4226 formulas survived this way in a 281-answer archive where the image path would have shown nothing.

## Never deduplicate formula images

Zhihu renders inline math as `https://www.zhihu.com/equation?tex=…` image URLs. A de-duplication key that strips the query string collapses **every** formula into one key (`equation`), and the renderer then drops all but the first per volume. Measured on a 281-answer technical corpus: 2121 image references in the Markdown produced **49** rendered images — a silent 97% loss, and a PDF-level "has at least one image" check still passed.

Rules:

1. Treat `/equation?tex=`, `/latex`, and `mathjax` URLs as opaque; never include them in a "same asset" key.
2. Deduplicate only real image files (`zhimg.com/v2-*_(r|is|b|p|720w).jpg`), where the suffix variants genuinely are the same picture.
3. Verify images two-sided: `distinct ≤ rendered ≤ references`. A single-sided "rendered > 0" assertion is what let the 49-image regression ship.

## Two image contracts

Pick one per project via `job.json.images`:

- **`embed`** — the four invariants below apply; the PDF carries real image objects.
- **`links`** — no `<img>` is emitted. Each Markdown image becomes
  `<span class="imgref"><b>图 N</b>` wrapping an anchor whose text is the original URL (left rule + tinted block).
  `verify` then counts `imgref` blocks against body image references instead of PDF objects.
  The `_720w` rewrite is **skipped** in this mode: the reader wants the address, not a thumbnail.

## Images: four invariants (embed mode)

1. **Real elements only.** Emit `<img class="artimg" src="…">` from Markdown image syntax. A placeholder box is a failed delivery.
2. **`_720w` rewrite with query tolerance.** Zhihu serves `…_r.jpg?source=2c26e567`; a rewrite regex anchored at `$` without allowing `(\?.*)?` silently skips 320 of 354 measured images. Measured effect of the fix on one image: 158,463 B → 50,622 B.
3. **Duplicate collapse.** The same picture arrives twice (`_r` and `_720w`, sometimes with a `/50/` size segment). Key by basename after stripping `_r|_is|_b|_p|_720w`, and drop an adjacent repeat. Measured: 51 of 71 articles affected; 354 markers → 196 unique; a 71-article set went 240 MB → 25 MB.
4. **WeChat variant.** Strip the `#imgIndex=` fragment before rendering.

Max width 100%, `break-inside: avoid`, centered — the module in `lib/pdf.mjs` already does this.

## Print settings that matter

```js
spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--no-default-browser-check', '--disable-background-networking',
  '--user-agent=<real Chrome UA>', '--user-data-dir=/tmp/zh-pdf-profile',
  '--no-pdf-header-footer', '--virtual-time-budget=45000',
  '--print-to-pdf=<out>', 'file://<html>',
])
```

- Delete `<out>` first: an existing file can otherwise pass a size check from the previous run.
- Real UA: headless defaults trigger CDN rejections and hangs.
- Dedicated `--user-data-dir`: avoids lock contention with the user's Chrome.
- `--virtual-time-budget`: lets remote images finish before capture; raise it for image-heavy volumes.

## Layout baseline

A4, 20/17/19/17 mm margins, 10.8pt body at 1.86 line height, `text-indent: 2em` with justified text, `orphans/widows: 3`. Headings use a serif face for authority; body uses PingFang SC. Quote blocks and code blocks are tinted, never full-bleed dark. Themes: `blue`, `red`, `brown`, each defining accent, dark, quote, and code colors.

## Cover and table of contents

Cover carries an eyebrow label (source and threshold), the volume title, the item count, generation date, and a copyright note. The TOC lists `01 … NN` anchor rows linking to `#a-<index>`; the verifier checks that anchor count equals the article count.

## Cost reference

| set | pages | images | time |
| --- | --- | --- | --- |
| 100 mixed answers/articles, 13 volumes | 237 (full set) | 68 objects | minutes |
| 71-article column, 7 volumes | 1010 | 196 unique | ~8 min |
| 6-item smoke test, 3 volumes | 17 | 3 | seconds |

Serial rendering is correct; parallel printing competes for CPU and destabilizes timing.

## Link-mode checklist

- No `class="artimg"` may appear in the HTML — if one does, the mode was not plumbed through.
- Every body image reference (equation images excluded) must produce exactly one `imgref`.
- Long URLs must break: `word-break: break-all`, 8.4pt, so a 200-char zhimg URL cannot overflow.
- Captions are only as good as the corpus alt text: a literal alt of `image` yields `图 N` with no caption.
