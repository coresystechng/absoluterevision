# In-app file reader

Assignment files with `.pdf`, `.docx`, and `.pptx` extensions have a **Read** action when the current user can download the file. Reading retains the existing restriction to team administrators and the assignment's assignee. Downloads remain available separately.

No paid viewer, conversion API, account, or additional service is required. Existing Dropbox storage and application hosting still carry their normal usage limits. The browser fetches file bytes to display them, without requiring the user to save a local file.

## Rendering and open-source licenses

- **PDF:** Mozilla PDF.js (`pdfjs-dist`, Apache-2.0), with a locally bundled worker, fonts, character maps, and decoders. Supports page navigation, selectable text, and zoom. Scanned documents remain images; OCR is not included. Password-protected and damaged files show a fallback message.
- **DOCX:** `docx-preview` (Apache-2.0), rendered in an iframe that allows same-origin DOM access but does not allow scripts, forms, downloads, popups, or navigation of the parent. Its content security policy blocks network resources. HTML alt-chunks and comments are disabled. Document layout is approximate; fonts depend on available or embedded fonts.
- **PPTX:** application-owned reading view using JSZip (MIT option of its MIT/GPL dual license) and browser XML parsing. Reads slides in presentation relationship order and shows paragraphs, table text, and supported embedded raster images. It does not recreate slide layouts, charts, SmartArt, animations, videos, or speaker notes. No uploaded HTML is injected into the app.

Dependency licenses are emitted under `/reader-assets/licenses/` during production builds. PDF.js asset directories also retain their bundled licenses and notices. Reader libraries are loaded on demand.

## Access and limits

`GET /api/assignment-files/read?fileId=<id>` verifies the session and retrieves the file by that verified identity. It checks assignment access, ready status, type, and size before contacting Dropbox. The public reader URL is rewritten to the existing download function with `operation=read`; its handler lives outside `api/` so the project stays within the free-plan function budget. Development uses the same mapping. It streams the original bytes with `private, no-store` and `nosniff`; it never exposes the Dropbox access token or accepts arbitrary remote URLs. The service worker does not cache document responses or precache PDF support assets.

The original-file limit is 25 MB, with a streaming size check. Office archives have an expanded-size limit of 100 MB, a per-entry limit of 25 MB, and a maximum of 2,000 ZIP entries. ZIP64, encrypted archives, external linked resources, and presentations exceeding 300 slides are rejected with a download fallback. Cached bytes and render tasks are discarded when the reader closes; pending requests are aborted. Preview failures do not change or delete original files.

## Verification

```sh
npm test -- src/components/FileReader.test.tsx src/lib/office-reader.test.tsx server/api/assignment-file-reader.test.ts server/api/assignment-file-auth.test.ts
npx playwright test e2e/file-reader.spec.ts
npm run build
```

Browser tests exercise real document parsers and the PDF worker using generated sample documents at desktop and mobile sizes. Their file-fetch boundary is mocked; production credentials and a live Dropbox account are not used. Before rollout, also try representative real documents through a signed-in assignment and confirm Dropbox delivery in the deployment environment, especially for larger files.
