# AllyVision

**AllyVision** is an AI-powered accessibility assistant for the web, built as a Chrome extension with a dedicated developer workspace. It improves image accessibility by analyzing both the **image itself** and the **surrounding page context** to generate better alt text and image descriptions.

The product is designed for two real use cases:

- **User mode** for people browsing inaccessible websites, especially blind and low-vision users who need fast, contextual image understanding.
- **Developer mode** for frontend developers, accessibility testers, QA engineers, and content teams who need to audit, review, and remediate image accessibility issues efficiently.

AllyVision combines **AI-assisted caption generation**, **page-level accessibility scanning**, **human review workflows**, and **live in-page application of alt text** in one extension-first product.

---

## Table of contents

- [Overview](#overview)
- [Key capabilities](#key-capabilities)
- [User mode](#user-mode)
- [Developer mode](#developer-mode)
- [How AllyVision works](#how-allyvision-works)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Installation](#installation)
- [Build and load the extension](#build-and-load-the-extension)
- [Provider configuration](#provider-configuration)
- [Accessibility support](#accessibility-support)
- [Data storage](#data-storage)
- [Supported workflows](#supported-workflows)
- [Known limitations](#known-limitations)
- [Project status](#project-status)

---

## Overview

Many websites still contain images with:

- missing alt text
- weak or generic alt text such as `image`, `photo`, or raw file names
- descriptions that ignore the page context around the image

For screen-reader users, this creates a poor browsing experience. For developers, fixing image accessibility at scale is often repetitive and easy to postpone.

AllyVision addresses both sides of that problem.

It scans web pages, identifies images with missing or weak descriptions, extracts surrounding context such as headings and nearby text, and uses AI providers like **OpenAI** and **Gemini** to generate improved image descriptions. Those results can then be reviewed, copied, or applied directly to the live page.

---

## Key capabilities

### Accessibility scanning
- Detects images with **missing alt text**
- Detects images with **weak or low-value alt text**
- Supports multiple scan scopes to reduce page noise
- Preserves scan state for the current page

### Context-aware caption generation
- Uses **image content + webpage context** together
- Supports multiple AI providers
- Supports multiple caption styles
- Returns generated captions with confidence and reasoning metadata

### Assistive user workflow
- Scan the page for problem images
- Describe the **current image** the user is focused on or hovering over
- Jump directly to the relevant result card
- Copy or apply generated descriptions
- Retry failed generations without rerunning the full page

### Developer remediation workflow
- Dedicated **developer workspace**
- Accessibility score and issue summary
- Review, approve, reject, and edit captions
- Batch selection and batch apply flows
- Decorative-image handling with empty-alt support
- Markdown, JSON, and GitHub issue export
- Activity history and undo support for applied captions

---

## User mode

User mode is designed as an **assistive browsing workflow**, not just a technical audit panel.

### User mode features
- **Scan this page** to find images with missing or weak descriptions
- **Describe current image** for the image currently focused, hovered, or clicked on the page
- **Describe problem images** to generate suggestions for all flagged images from the latest scan
- Inline editing of generated captions before applying them
- Copy caption or apply caption directly to the live page
- Dismiss result cards for the current session
- Retry failed image generations
- Context strength labels such as:
  - Strong context
  - Medium context
  - Limited context
- Description style selection in the main UI:
  - Concise
  - Detailed
  - Text-aware
- Accessibility-first status updates and live-region announcements

### User mode experience goals
- low friction
- keyboard-friendly flow
- screen-reader compatibility
- understandable feedback even when AI generation fails or quotas are reached

---

## Developer mode

Developer mode is a structured accessibility review and remediation workspace.

### Developer mode features
- Accessibility score for the current page
- Issue severity grouping:
  - Critical
  - Moderate
  - Review
  - Resolved
- Issue categories such as:
  - Content image
  - Decorative candidate
  - Branding/navigation
  - Text-heavy image
  - Manual review
- Manual caption review workflow:
  - Approve
  - Reject
  - Regenerate
  - Mark decorative
  - Apply
  - Undo last apply
- Batch selection support:
  - approve selected
  - apply selected
  - clear selection
  - select ready items
  - regenerate failed items
- Export support:
  - Markdown audit
  - JSON audit
  - GitHub issue template
- Review history for the selected image
- Developer recommendations panel with prioritized next steps
- Selected-item advisory panel for contextual guidance

### Decorative image handling
Developer mode supports explicitly marking an image as **decorative**, which allows:
- approval of an empty alt value
- application of empty alt directly to the page
- inclusion of decorative-empty-alt decisions in batch apply flows

---

## How AllyVision works

### 1. Scan
The content script scans eligible `img` elements on the page and filters them based on the selected scope.

It captures:
- image source
- current alt text
- dimensions
- inferred role
- nearby context such as headings, captions, links, and surrounding text

### 2. Detect issues
The extension flags images that are:
- missing alt text
- using weak or low-value alt text

### 3. Generate suggestions
The background service worker sends relevant image candidates to the selected AI provider.

Each provider receives:
- the image candidate
- surrounding page context
- the selected caption mode

### 4. Review results
Results are shown in the popup or developer workspace with:
- status
- confidence
- issue type
- context metadata
- editable suggested alt text

### 5. Apply to the page
Generated or manually edited captions can be applied directly to the live webpage by matching the stored candidate ID back to the corresponding image element.

---

## Screenshots

Add project screenshots here before publishing.

### Extension popup
`docs/screenshots/popup-overview.png`

![AllyVision popup overview](docs/screenshots/popup-overview.png)

### User mode results
`docs/screenshots/user-mode-results.png`

![User mode results](docs/screenshots/user-mode-results.png)

### Describe current image flow
`docs/screenshots/current-image-flow.png`

![Describe current image](docs/screenshots/current-image-flow.png)

### Developer workspace
`docs/screenshots/developer-workspace.png`

![Developer workspace](docs/screenshots/developer-workspace.png)

### Developer review actions
`docs/screenshots/developer-review-actions.png`

![Developer review actions](docs/screenshots/developer-review-actions.png)

### Export and recommendations
`docs/screenshots/developer-exports.png`

![Developer exports](docs/screenshots/developer-exports.png)

> Recommended folder structure for screenshots:
>
> ```text
> docs/
> └── screenshots/
>     ├── popup-overview.png
>     ├── user-mode-results.png
>     ├── current-image-flow.png
>     ├── developer-workspace.png
>     ├── developer-review-actions.png
>     └── developer-exports.png
> ```

---

## Tech stack

- **Frontend/UI:** React + TypeScript
- **Build tooling:** Vite
- **Extension tooling:** CRXJS + Chrome Extension APIs
- **Storage:** `chrome.storage.local`
- **AI providers:** OpenAI and Gemini
- **Shared workspace package:** shared types, constants, and utilities

---

## Architecture

```mermaid
flowchart TD
    U[User] --> P[Extension Popup UI]
    U --> D[Developer Workspace]

    P -->|scan request| C[Content Script]
    P -->|generate request| B[Background Service Worker]
    P -->|settings updates| S[(chrome.storage.local)]

    D -->|review/apply/export| B
    D -->|apply captions| C
    D -->|persist workspace state| S

    C -->|scan DOM| DS[DOM Scanner]
    DS -->|image candidates + issues| C
    C -->|apply alt text| W[Current Webpage DOM]
    C -->|save page state| S

    B -->|load settings| S
    B -->|provider selection| F[Provider Factory]
    F --> O[OpenAI Provider]
    F --> G[Gemini Provider]

    O -->|caption results| B
    G -->|caption results| B

    B -->|results| P
    B -->|results| D
    B -->|recent scan history| S

    S -->|restore page state| P
    S -->|restore workspace state| D
```

### Main components

#### Popup
Handles the user-facing experience:
- scan
- generate
- describe current image
- copy/apply/retry
- settings and provider configuration

#### Content script
Handles page-level work:
- scan current DOM
- extract context
- track focused/current image
- apply generated alt text to live page
- automation behavior for reloads, mutations, and route changes

#### Background service worker
Handles provider-facing generation logic:
- load settings
- route generation requests
- normalize results
- save recent scan records

#### Developer workspace
Handles structured remediation:
- review and edit suggestions
- batch actions
- issue categorization
- report exports
- workspace persistence

#### Shared package
Provides:
- shared message models
- image and caption types
- settings types
- utility helpers

---

## Repository structure

```text
allyvision/
├── apps/
│   └── extension/
│       ├── public/
│       ├── src/
│       │   ├── background/
│       │   ├── content/
│       │   ├── developer/
│       │   ├── lib/
│       │   ├── popup/
│       │   └── styles/
│       └── vite.config.ts
├── packages/
│   └── shared/
│       └── src/
│           ├── constants/
│           ├── types/
│           └── utils/
└── README.md
```

---

## Installation

### Install dependencies

Using npm:

```bash
npm install
```

Using pnpm:

```bash
pnpm install
```

If `pnpm` is not installed:

```bash
npm install -g pnpm
```

---

## Build and load the extension

### Build

```bash
pnpm build
```

### Load in Chrome

1. Open `chrome://extensions`
2. Turn on **Developer mode**
3. Click **Load unpacked**
4. Select the built extension output folder

---

## Provider configuration

AllyVision currently supports:

- **OpenAI**
- **Gemini**

### OpenAI
Paste a valid OpenAI Platform API key into the extension settings.

### Gemini
Paste a valid Gemini API key into the extension settings.

> A ChatGPT subscription is not the same as OpenAI API access.

---

## Accessibility support

Accessibility is a core product goal, not an afterthought.

Current support includes:
- clear status grouping and visible state labels
- keyboard-accessible controls in popup and workspace
- screen-reader-friendly live announcements
- skip link to results in the popup
- result cards with readable structure and explicit labels
- focus movement to relevant results after scan/generate flows
- accessible error and status messaging
- support for user flows that prioritize the currently focused image

---

## Data storage

The project currently uses `chrome.storage.local`.

### Stored locally
- extension settings
- provider selection
- API key
- page scan summaries
- page processing results
- recent scan history
- provider cooldown records
- developer workspace state
- review decisions and batch selections
- applied alt state and undo state

This keeps the project self-contained and easy to run locally as a Chrome extension.

---

## Supported workflows

### Popup workflow
1. Scan the page
2. Review missing and weak image descriptions
3. Generate contextual suggestions
4. Edit captions if needed
5. Copy or apply captions directly to the page

### Current image workflow
1. Focus, hover, or click an image on the page
2. Use **Describe current image**
3. Jump directly to the matching result card
4. Review, copy, or apply the generated description

### Developer workflow
1. Open the developer workspace from the extension
2. Review issue list, severity, and category
3. Approve, reject, regenerate, or mark decorative
4. Apply captions singly or in batch
5. Export the audit as markdown, JSON, or GitHub issue format

---

## Known limitations

- Some websites block or complicate image access
- Some pages aggressively re-render images or replace DOM nodes
- Heuristic filtering still varies by site structure
- AI provider quotas and rate limits can interrupt generation
- API keys are stored locally for project simplicity rather than behind a backend proxy

---

## Project status

AllyVision is a complete, extension-first AI accessibility project with:
- a functional assistive user mode
- a dedicated developer review workspace
- contextual AI-based image description generation
- live application of alt text on webpages
- structured export and remediation workflows
- modular architecture for continued growth

This repository reflects the implemented product as it stands today.
