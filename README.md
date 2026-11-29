<div align="center">
  <img src="zotero-obsidian-sync/content/icons/icon-128.png" width="80" height="80" alt="文献同步到 Obsidian 的项目图标" />
  <h1>Zotero Obsidian Sync</h1>
  <p><strong>从文献摘录，到自己的知识库。</strong></p>
  <p><a href="https://zotero-chinese.com/plugins/"><img src="https://zotero-chinese.com/badges/listed.svg" alt="Zotero 中文社区 · 已收录" /></a></p>
  <p>简体中文 · <a href="README.en.md">English</a></p>
</div>

![文献与高亮从 Zotero 单向同步到 Obsidian，汇集原文摘录与个人思考](docs/assets/readme-hero-zh.svg)

<p align="center">
  <strong>Zotero 插件</strong> &nbsp; · &nbsp; Markdown 笔记 &nbsp; · &nbsp; 保留个人内容
</p>

## 阅读与思考，在同一处相遇

**Zotero Obsidian Sync** 将 Zotero 中的文献信息、PDF 高亮、批注和选中的论文插图整理为 Obsidian 笔记。文献继续在 Zotero 中管理，阅读中的发现与自己的思考则在知识库中汇集。

插件直接写入 Obsidian 笔记库，**无需额外安装 Obsidian 插件**。

## 识别 PDF 插图，按需导入笔记

打开个人文库中的本地 PDF 后，插件默认在后台识别带编号图注的插图，例如「图 3」或「Fig. 2」。识别在本机完成，支持最大 64 MB 的 PDF，无需配置视觉模型或 API 密钥。也可以关闭自动识别，按需从阅读器侧栏启动。

在右侧「文献插图」中可按页预览缩略图，勾选后一并导入 Obsidian。所选图片会嵌入对应的文献笔记，保留图注以及带作者、年份和页码的引用，点击引用即可回到 Zotero 中的原页。遇到扫描页、漏识别的插图，或只想摘录某个子图时，也可以手动框选区域，连同评论和标签导入笔记。

[查看手动框选插图的操作步骤](docs/使用说明.md#手动框选插图)

## 为文献笔记准备的能力

<table>
<tr>
<td width="50%" valign="top">
<h3>📚 文献信息，自动归集</h3>
<p>支持自动与手动同步，将标题、作者、期刊、DOI、分类与标签整理进笔记。</p>
</td>
<td width="50%" valign="top">
<h3>🖍️ 高亮批注，有序呈现</h3>
<p>按颜色含义归类高亮，保留评论、标签和原文定位链接。</p>
</td>
</tr>
<tr>
<td valign="top">
<h3>🗂️ 分类层级，跟随文献</h3>
<p>按需选择同步范围，保留分类目录结构，并跟随分类和文献的位置变化更新笔记。</p>
</td>
<td valign="top">
<h3>✍️ 自己的思考，继续保留</h3>
<p>同步更新插件管理的内容，同时保留管理区域外的个人笔记与自定义属性。</p>
</td>
</tr>
<tr>
<td valign="top">
<h3>∑ 公式上下标，按需识别</h3>
<p>手动调用视觉模型识别单条高亮中的公式与上下标，将结果同步至 Obsidian。</p>
</td>
<td valign="top">
<h3>↺ 笔记去留，由你决定</h3>
<p>文献删除时可保留对应笔记或移入回收站，并支持随文献恢复笔记。</p>
</td>
</tr>
</table>

## 一篇笔记，连接原文与思考

| 文献信息 | 阅读摘录 | 个人思考 |
| :--- | :--- | :--- |
| 标题、作者、期刊与 DOI | 高亮、批注与添加文本 | 管理区域外的个人笔记 |
| 分类与标签 | 页码与原文定位链接 | 自定义笔记属性 |

可折叠的设置分组、模型厂商配置及样式检查与修复，让同步方式适应自己的笔记习惯。

## 适合这样的研究日常

**在 Zotero 中阅读 → 在 Obsidian 中整理 → 在笔记之间建立联系。**

适合用 Zotero 管理文献、用 Obsidian 梳理研究思路的用户，减少重复复制与排版，将阅读积累为可检索、可关联的研究笔记。

---

**功能范围**：面向个人文库，采用 Zotero → Obsidian 的单向笔记同步；不复制 PDF 附件，不将 Obsidian 修改写回 Zotero。普通同步不调用视觉模型。

[项目致谢与第三方组件](docs/致谢.md)
