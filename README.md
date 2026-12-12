<div align="center">

# pdf2cbt Studio

**Offline-first JEE PDF-to-CBT converter, mobile question cropper, interactive mock test engine, and analytics dashboard.**

[![Live App](https://img.shields.io/badge/Live_App-GitHub_Pages-3F51B5?style=for-the-badge&logo=github)](https://librespark-crypto.github.io/PDF2CBT/)
[![Settings](https://img.shields.io/badge/App-Settings-0F766E?style=for-the-badge)](https://librespark-crypto.github.io/PDF2CBT/settings/)
[![Deploy Status](https://img.shields.io/github/actions/workflow/status/librespark-crypto/PDF2CBT/deploy.yml?branch=main&style=for-the-badge&label=Deploy)](https://github.com/librespark-crypto/PDF2CBT/actions/workflows/deploy.yml)

![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss)
![PWA](https://img.shields.io/badge/PWA-Offline_Ready-1B8A5A?style=flat-square)

</div>

---

## Live Links

- **Web App:** [https://librespark-crypto.github.io/PDF2CBT/](https://librespark-crypto.github.io/PDF2CBT/)
- **Settings & Storage:** [https://librespark-crypto.github.io/PDF2CBT/settings/](https://librespark-crypto.github.io/PDF2CBT/settings/)

---

## Features

- **Mobile-First PDF Cropper & Studio** — Render PDFs locally in the browser using `pdfjs-dist` with a dedicated offline worker, crop questions into subjects/sections, manage answer keys, edit raw JSON, and preview tests.
- **Interactive CBT Test Engine** — Realistic JEE-style Computer-Based Test interface with countdown timer, question status palette, mark-for-review, zoom controls, and support for MCQ, numerical, and multi-select questions.
- **Detailed Test Analytics** — Subject-wise and question-level performance breakdown with `recharts` visualizations, re-evaluation support, and per-question revision notes.
- **100% Offline-First PWA** — All projects, cropped assets, and test attempts are persisted locally in IndexedDB (`idb`) with Service Worker caching (`sw.js`) and installable PWA manifest.
- **ZIP Export & Import (`pdf2cbt` v2.6.0)** — Export and import flat-root `.zip` test packages (`data.json` + cropped PNGs or source PDF) compatible with the [pdf2cbt schema](docs/PDF2CBT_SCHEMA.md).

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Framework | Next.js 16, React 19, TypeScript |
| Styling & Icons | Tailwind CSS v4, Lucide React |
| PDF & Archives | `pdfjs-dist`, `pdf-lib`, `jszip` |
| Local Persistence | IndexedDB (`idb`), Service Worker, Web Manifest |
| Charts & Validation | `recharts`, `zod` |
| Deployment | GitHub Pages + GitHub Actions (`output: "export"`) |

---

## Local Development

```bash
# Install dependencies
npm install --legacy-peer-deps

# Start development server
npm run dev

# Typecheck & lint
npm run typecheck
npm run lint
```

### Static Export (GitHub Pages Build)

```bash
# Builds static output into ./out with basePath=/PDF2CBT
npm run build:pages
```

Pushes to `main` automatically trigger [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) to build `./out` and deploy to GitHub Pages.

---

## Project Structure

```text
├── docs/                  # pdf2cbt v2.6.0 schema reference
├── public/                # PWA manifest, service worker, PDF worker, sample PDFs
├── scripts/               # GitHub Pages static build & sample PDF scripts
└── src/
    ├── app/               # App Router pages (Home, Create, Studio, CBT, Analysis, Tests, Settings)
    ├── components/        # MobileShell, ProjectCard, Studio stages, UI primitives
    └── lib/               # PDF engine, pdf2cbt schema/scoring/ZIP, IndexedDB storage
```
