# Changelog

All notable changes to this project will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).


## [3.3.0] - 2026-12-01

### Added
- Zotero 11 compatibility

### Changed
- The dialog remembers the last conversion direction instead of resetting to Markers → Zotero citations. Fixes https://github.com/Juris-M/zotero-odf-scan-plugin/issues/73

### Fixed
- DOCX: markers mixing My Library (zu:) and group (zg:) items
- DOCX: a stray "{" earlier in the document could swallow text into the next marker
- DOCX: "&" and quotes in marker text were double-escaped
- DOCX: Zotero citations → pandoc/markers skipped citations whose field runs carry formatting
- DOCX: locators are stored as Zotero does (e.g. "33-35" with label page, not "p. 33-35")
- DOCX: placeholder citation text now has parentheses, as in ODF
- Pandoc: curly-brace locators (`{pp. 33-35}`, `pp. {iv, vi}`, `{1; 3}`); non-numeric locators are braced when converting to pandoc
- Pandoc: citation keys of group-library items are found
- ODF: pandoc → citations produced a corrupt document when a title contained "&" or "<"
- ODF: suppress-author was lost on all but the first item of a multi-item citation
- ODF: Zotero document preferences were only partly removed from converted documents

## [3.2.2] - 2026-08-01

### Fixed
- Fix pandoc curly syntax for locators

## [3.2.1] - 2026-05-27

### Fixed
- Fix parsing markers across footnotes in Word

## [3.2.0] - 2026-04-02

### Fixed
- parsing of pandoc syntac for prefix/suffix/suppress author
- various smaller bug fixes on other formats


### Changes
- Fully update architecture to reflect new capabilities since 3.0

## [3.1.1] - 2026-04-01

### Fixed
- \u2068\u2069 characters in converted pandoc citations
- pandoc citations with multiple items convert to individual, not mulitple items (causing failure when using refresh immediately)


## [3.1.0] - 2026-03-24

### Fixed
- DOCX scan now processes footnotes and endnotes (citations in footnotes were silently skipped)
- Marker-to-citation conversion falls back to URI-only field when item is not in the currently loaded library, matching ODF behaviour
- Friendly error message when the output file is locked or open in another application (DOCX and ODF)
- Dialog now respects Zotero's dark mode

## [3.0.0] - 2024-12-01

### Changed
- Migrated to Zotero 7 bootstrap plugin architecture
- Replaced wizard-based UI with a single-page dialog
- Added DOCX (.docx) support alongside existing ODF (.odt/.fodt) support
- Added pandoc citation format support (markers ↔ Zotero citations, both ODF and DOCX)
- Localization converted to Fluent (.ftl) format for Zotero 7 compatibility
- Chrome package now registered programmatically (no chrome.manifest)
