# In-app file reader

Ready `.pdf`, `.docx`, `.pptx`, and `.txt` files have a **View** action in assignments and client submissions. Assignment previews require the same access as downloads. Client submission previews use the submission inbox's admin and visibility rules, and are available before conversion. Downloads remain available separately.

No paid viewer, conversion API, account, or additional service is required. Existing Dropbox storage and application hosting still carry their normal usage limits. The browser fetches file bytes to display them, without requiring the user to save a local file.

## Rendering and open-source licenses

- **PDF:** Mozilla PDF.js (`pdfjs-dist`, Apache-2.0), with a locally bundled worker, fonts, character maps, and decoders. Supports continuous scrolling with pages rendered near the viewport, selectable text, and zoom. Scanned documents remain images; OCR is not included. Password-protected and damaged files show a fallback message.
- **DOCX:** `docx-preview` (Apache-2.0), rendered in an iframe that allows same-origin DOM access but does not allow scripts, forms, downloads, popups, or navigation of the parent. Its content security policy blocks network resources. HTML alt-chunks and comments are disabled. Word content flows continuously in the main reader scroll area. Document layout is approximate; fonts depend on available or embedded fonts.
- **TXT** previews preserve line breaks and wrap long lines in UTF-8 text.
- **PPTX:** `@aiden0z/pptx-renderer` pinned to 1.4.0 (Apache-2.0), loaded only when a presentation is opened. The browser renders slide layouts, text, images, shapes, tables, charts, and supported SmartArt in a continuous, windowed list. Zoom uses the renderer's responsive fit calculation. **Text view** retains the application-owned JSZip/XML reader and is selected automatically if visual initialization fails. Fonts and unsupported effects can differ from PowerPoint; animation playback, arbitrary EMF/WMF artwork, and speaker notes are not implemented. Optional PDF fallback auto-loading is disabled, and external media is blocked. No conversion server or subscription is required.

The visual renderer bundles `mtx-decompressor` under MPL-2.0; its unchanged-source link and license, the renderer's Apache license, ECharts/zrender notices, and ECMA provenance are preserved under `/reader-assets/licenses/`. Preserve these notices when updating or forking the dependency. Our existing JSZip dependency uses its MIT licensing option.

Dependency licenses are emitted under `/reader-assets/licenses/` during production builds. PDF.js asset directories also retain their bundled licenses and notices. Reader libraries are loaded on demand.

## Access and limits

`GET /api/assignment-files/read?fileId=<id>` and `GET /api/client-submissions?action=read&submissionId=<id>&fileIndex=<index>` verify the session and check file access, ready status, type, and size before contacting Dropbox. The assignment reader URL is rewritten to its existing download function with `operation=read`. The submission reader uses the existing inbox function. Both stream original bytes with `private, no-store` and `nosniff`, using a stored file ID to fetch from Dropbox. The service worker does not cache document responses or precache PDF support assets.

The original-file limit is 25 MB, with a streaming size check. Office archives have an expanded-size limit of 100 MB, a per-entry limit of 25 MB, and a maximum of 2,000 ZIP entries. ZIP64, encrypted archives, external linked resources, and presentations exceeding 300 slides are rejected with a download fallback. Cached bytes and render tasks are discarded when the reader closes; pending requests are aborted. Preview failures do not change or delete original files.

## Verification

```sh
npm test -- src/components/PresentationReader.test.tsx src/lib/pptx-viewer.test.tsx src/components/FileReader.test.tsx src/lib/office-reader.test.tsx server/api/assignment-file-reader.test.ts server/api/assignment-file-auth.test.ts
npx playwright test e2e/file-reader.spec.ts
npm run build
```

Browser tests exercise real document parsers and the PDF worker using generated documents plus four upstream PPTX examples at desktop and mobile sizes. The presentation corpus covers charts/SmartArt, embedded fonts, picture cropping, and table extents; source revisions, hashes, and license notices are retained in `e2e/fixtures/pptx-renderer/`. Checks include visual/text switching, zoom, closing the viewer, and absence of external requests for the fixtures. These are integration checks, not a numerical guarantee of PowerPoint rendering parity. Their file-fetch boundary is mocked; production credentials and a live Dropbox account are not used. Before rollout, also try representative real documents through a signed-in assignment and confirm Dropbox delivery in the deployment environment, especially for larger files.
