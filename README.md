# Parallel Bible

A two-column parallel Bible reader for iPad: two translations side by side, aligned verse by verse, with a notes margin and a ruled margin for Apple Pencil ink.

## Bible text

The four bundled translations are in the public domain.

- **King James Version (KJV)**, 1769 standard text. Source: eBible.org (`eng-kjv`), taken from the copy in [seven1m/open-bibles](https://github.com/seven1m/open-bibles).
- **World English Bible (WEB)**. Source: eBible.org (`eng-web`), taken from the copy in [seven1m/open-bibles](https://github.com/seven1m/open-bibles).
- **Berean Standard Bible (BSB)**, dedicated to the public domain in 2023. Source: eBible.org (`eng-bsb`), taken from the copy in [seven1m/open-bibles](https://github.com/seven1m/open-bibles).
- **American Standard Version (ASV)**, 1901. Source: the CrossWire SWORD module, taken from the copy in [scrollmapper/bible_databases](https://github.com/scrollmapper/bible_databases). Psalm titles were checked against the Zefania copy in open-bibles.


The 66 books of the Protestant canon are included. Footnotes and cross-references were removed. In the KJV, the words the translators supplied are shown in italics.

## Fonts

[Newsreader](https://github.com/productiontype/Newsreader) and [Inter](https://github.com/rsms/inter) are self-hosted under the SIL Open Font License 1.1. The license texts are in `fonts/`.

## Offline use

The app is a web app with a service worker. On the first visit it saves the app and all four translations (about 17 MB) in the browser, so after that it opens and reads with no internet. Each time it opens online it checks for a new version and installs it by itself. Settings > What’s new lists the changes, and changelog.js holds that list. On iPad, add it to the Home Screen and open it from there once while online, because the Home Screen app keeps its own storage, separate from Safari.

## Pencil ink

The right margin takes Apple Pencil (or a mouse on a computer). Fingers still scroll. Each stroke is tied to the verse beside where it starts, so it moves with that verse when the text size changes. The pen button changes colour, and there is an eraser and undo.

## Your notes

Notes, Pencil ink, highlights, underlines and bold marks are saved in the browser on your device (IndexedDB). They are never sent anywhere. Use Settings > Export backup to keep a copy.
