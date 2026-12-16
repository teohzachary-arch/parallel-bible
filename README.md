# Parallel Bible

A two-column parallel Bible reader for iPad: two translations side by side, aligned verse by verse, with a notes margin and a ruled margin for Apple Pencil ink.

## Bible text

The four bundled translations are in the public domain.

- **King James Version (KJV)**, 1769 standard text. Source: eBible.org (`eng-kjv`), taken from the copy in [seven1m/open-bibles](https://github.com/seven1m/open-bibles).
- **World English Bible (WEB)**. Source: eBible.org (`eng-web`), taken from the copy in [seven1m/open-bibles](https://github.com/seven1m/open-bibles).
- **Berean Standard Bible (BSB)**, dedicated to the public domain in 2023. Source: eBible.org (`eng-bsb`), taken from the copy in [seven1m/open-bibles](https://github.com/seven1m/open-bibles).
- **American Standard Version (ASV)**, 1901. Source: the CrossWire SWORD module, taken from the copy in [scrollmapper/bible_databases](https://github.com/scrollmapper/bible_databases). Psalm titles were checked against the Zefania copy in open-bibles.

The **English Standard Version (ESV)** is not bundled. It can be read online only, through Crossway's [ESV API](https://api.esv.org/), with the reader's own key saved in their browser. No ESV text is stored in this repository. Scripture quotations marked “ESV” are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.

The 66 books of the Protestant canon are included. Footnotes and cross-references were removed. In the KJV, the words the translators supplied are shown in italics.

## Fonts

[Newsreader](https://github.com/productiontype/Newsreader) and [Inter](https://github.com/rsms/inter) are self-hosted under the SIL Open Font License 1.1. The license texts are in `fonts/`.

## Your notes

Notes, highlights, underlines and bold marks are saved in the browser on your device (IndexedDB). They are never sent anywhere. Use Settings > Export backup to keep a copy.
