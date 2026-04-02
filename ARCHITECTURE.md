
---

### `docs/ARCHITECTURE.md`

```md
# AllyVision Architecture

## Overview

AllyVision is structured as a Chrome extension with a shared package for reusable types and utilities.

The current architecture is intentionally modular so the extension can grow from an MVP into a more complete product.

## High-level flow

1. The popup loads settings and current-page state.
2. The content script scans the page and identifies candidate images.
3. The popup or auto mode triggers caption generation.
4. The background service worker calls the selected AI provider.
5. Generated captions are returned and optionally applied to the page.
6. The current page state is saved so results can be restored later.

## Major modules

## 1. Popup

Location:
- `apps/extension/src/popup`

Responsibilities:
- render the user interface
- show scan results
- expose settings
- trigger manual scan/generate/apply flows
- display retry actions and provider/site state

Key concepts:
- `useExtensionData` manages popup state and messaging
- `CaptionList` renders grouped result states
- `SettingsPanel` renders provider, scope, and automation controls

## 2. Content script

Location:
- `apps/extension/src/content`

Responsibilities:
- scan the DOM for images
- extract context around images
- inject generated alt text into the page
- support automatic processing
- detect route changes on SPA-style websites
- rehydrate previously applied captions when possible

Main files:
- `dom-scan.ts`
- `context-extractor.ts`
- `alt-injector.ts`
- `content-script.ts`

## 3. Background service worker

Location:
- `apps/extension/src/background`

Responsibilities:
- receive extension-level messages
- load settings
- instantiate the selected provider
- generate captions
- save recent scan history

The background layer isolates provider calls from popup rendering.

## 4. Provider layer

Location:
- `apps/extension/src/lib`

Responsibilities:
- define a provider abstraction
- support multiple AI backends
- normalize generation behavior across providers

Current providers:
- Gemini
- OpenAI

This abstraction keeps the rest of the extension independent from provider-specific API details.

## 5. Shared package

Location:
- `packages/shared/src`

Responsibilities:
- shared types
- constants
- utility functions

Examples:
- caption types
- messaging request/response types
- settings models
- storage keys

## Storage model

The extension currently uses `chrome.storage.local`.

### Stored data

#### Settings
Includes:
- provider
- API key
- scope
- automation toggles
- per-site pause map

#### Recent scans
Used to keep a lightweight history of recent processing runs.

#### Page states
Stores current-page results so the popup can restore them later.

#### Provider cooldowns
Used when quota/rate-limit issues occur so the extension does not repeatedly retry too aggressively.

## Scan pipeline

The content script:
1. finds eligible `img` elements
2. filters noisy/decorative/unsupported images
3. extracts contextual clues
4. creates `ImageCandidate` objects
5. flags missing or weak alt text as issues

## Generation pipeline

The background service worker:
1. receives the scan summary
2. filters to issue candidates
3. calls the selected provider per candidate
4. returns `CaptionProcessingResult[]`

Each candidate can end up as:
- generated
- applied
- failed
- skipped

## Apply pipeline

The popup or content script:
1. takes generated captions
2. matches them back to page images
3. injects alt text
4. updates result state to applied when successful

## Auto mode

Auto mode currently supports:
- auto scan
- auto generate
- auto apply

The content script drives this process on page load and route changes.

Per-site pause is enforced as an override on top of global settings.

## Design principles used

- clear separation of popup, page, and provider responsibilities
- shared typing across modules
- simple local persistence for MVP speed
- provider abstraction for future extensibility
- UI behavior aligned with accessibility workflows

## Future architecture extensions

Possible next additions:
- backend proxy for safer production API handling
- analytics/report export
- developer audit mode
- test harnesses for site filtering
- richer site-level automation policies