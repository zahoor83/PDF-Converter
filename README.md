# ZaK PDF

Free PDF tools that run entirely in the browser. Files are never uploaded: there is no server, no account and no limit.

Live site: https://pdf-converting.netlify.app/

## Tools

| Group | Tools |
| --- | --- |
| Convert | Images to PDF, Word to PDF, Text/Markdown/HTML/CSV to PDF, PDF to images, PDF to long image, PDF to text or Word, Scan to text (OCR, English and Urdu) |
| Edit & sign | Edit text, Annotate, Sign & add text, Fill PDF form, Redact, Crop |
| Manage | My files (import, folders, favourites), Recycle bin, Print |
| Organize | Merge, Split, Organize pages, Pages per sheet |
| Finish & secure | Compress PDF, Compress image (with a target size), Watermark, Page numbers, Protect, Unlock, Document details |

The app can be installed on phones and computers with the **Install app** button. Once installed, every tool works offline.

## Known limits

- Word to PDF keeps headings, lists, tables, links and images. It does not reproduce exact fonts, headers, footers or text boxes.
- PDF to Word extracts the text only, not the page design.
- Urdu, Arabic and other complex scripts are placed in converted PDFs as sharp images, so that text is not selectable.
- Edit text changes one line at a time, in a standard font close to the original. Other lines do not move.
- My files lives in the browser's storage on one device. Clearing browser data deletes it.
- Signatures are pictures, not certificate-based digital signatures.

## Development

There is no build step. Node.js 22 or newer and Google Chrome are needed only for the tests.

```
npm install
npm start          # http://localhost:8080
npm test           # unit tests
npm run test:e2e   # runs every tool in Chrome and checks the files it makes
```

- `js/tools.js` lists the tools; the interface is generated from it.
- `js/core/` does the work, `js/workspace.js` is the screen all tools share.
- `vendor/` holds self-hosted libraries. To update one, change its version in `package.json`, run `npm install && npm run vendor`, and raise `VENDOR` in `sw.js`.
- `vendor/fonts/*.ttf` are subsets of Noto Sans and JetBrains Mono. `coverage.js` lists the characters they contain.

## Deployment

Serve the repository root as static files. `netlify.toml` sets the publish folder and security headers for Netlify.

Library and font licences are in `vendor/licenses`.
