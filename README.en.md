<div align="center">
  <img src="zotero-obsidian-sync/content/icons/icon-128.png" width="80" height="80" alt="Project icon showing a document syncing to Obsidian" />
  <h1>Zotero Obsidian Sync</h1>
  <p><strong>From reading highlights to a knowledge base of your own.</strong></p>
  <p><a href="https://zotero-chinese.com/plugins/"><img src="https://zotero-chinese.com/badges/listed.svg" alt="Listed in the Zotero Chinese community plugin store" /></a></p>
  <p><a href="README.md">简体中文</a> · English</p>
</div>

![Papers and highlights flow from Zotero to Obsidian, bringing source material and personal notes together](docs/assets/readme-hero-en.svg)

<p align="center">
  <strong>Zotero plugin</strong> &nbsp; · &nbsp; Markdown notes &nbsp; · &nbsp; Personal content preserved
</p>

## Where reading meets reflection

**Zotero Obsidian Sync** brings bibliographic details, PDF highlights, annotations, and selected figures from Zotero into your Obsidian notes. Keep managing your papers in Zotero while bringing reading discoveries and your own thinking together in your knowledge base.

The plugin writes directly to your Obsidian vault. **No additional Obsidian plugin is required.**

## Find PDF figures and import them into a note

When you open a local PDF from your personal library, the plugin looks for figures with numbered captions such as “Fig. 2” or “图 3” in the background. Detection runs on your device for PDFs up to 64 MB and requires no vision model or API key. You can also turn off automatic detection and start a scan from the reader sidebar.

Preview thumbnails by page in the right sidebar, select the figures you want, and import them together. Each figure is embedded in the paper’s Obsidian note with its caption and a citation showing the author, year, and page. Clicking the citation reopens that page in Zotero. For a scanned page, a missed figure, or a single panel, you can select a rectangular region and import it with your comments and tags.

[Steps for importing a figure by hand (in Chinese)](docs/使用说明.md#手动框选插图)

## Built for literature notes

<table>
<tr>
<td width="50%" valign="top">
<h3>📚 Bibliographic details, together</h3>
<p>Sync automatically or manually, collecting titles, authors, journals, DOIs, collections, and tags in your notes.</p>
</td>
<td width="50%" valign="top">
<h3>🖍️ Highlights with context</h3>
<p>Group highlights by color and keep comments, tags, and links to the source passage.</p>
</td>
</tr>
<tr>
<td valign="top">
<h3>🗂️ Structure that follows your library</h3>
<p>Choose which collections to sync, preserve their folder hierarchy, and update note locations as collections and papers move.</p>
</td>
<td valign="top">
<h3>✍️ Your own thinking stays yours</h3>
<p>Update plugin-managed content while preserving personal notes outside managed sections and custom properties.</p>
</td>
</tr>
<tr>
<td valign="top">
<h3>∑ Math recognition on demand</h3>
<p>Manually invoke a vision model to recognize formulas, subscripts, and superscripts in a single highlight, then sync the result to Obsidian.</p>
</td>
<td valign="top">
<h3>↺ Control what happens to notes</h3>
<p>Keep a note or move it to trash when its paper is deleted, with support for restoring the note when the paper is restored.</p>
</td>
</tr>
</table>

## One note, from source to insight

| Paper details | Reading excerpts | Your perspective |
| :--- | :--- | :--- |
| Title, authors, journal, and DOI | Highlights, annotations, and added text | Personal notes outside managed sections |
| Collections and tags | Page numbers and source links | Custom note properties |

Collapsible settings, model provider configuration, and style checks and repair help fit synchronization into your note-taking workflow.

## For everyday research

**Read in Zotero → Organize in Obsidian → Connect ideas across notes.**

For researchers who manage papers in Zotero and develop ideas in Obsidian: spend less time copying and formatting, and build a searchable, connected collection of research notes.

---

**Scope**: one-way note synchronization from Zotero to Obsidian for personal libraries. PDF attachments are not copied, and Obsidian edits are not written back to Zotero. Regular synchronization does not invoke a vision model.

[Acknowledgements and third-party components](docs/致谢.md)
