# zotero_obsidian

仅通过一个 **Zotero 插件**实现 Obsidian 文献笔记实时同步（兼容 **Zotero 7–11**，含本机 11.0 beta）。

## 文档

- [设计文档](docs/设计文档.md) —— 调研结论、单插件架构、数据模型、同步流程、里程碑

## 方案一句话

在 Zotero 内监听条目/标注/删除事件，直接把 markdown 笔记原子写入 Obsidian vault 文件夹（Obsidian 的文件监视器会自动索引）；翻译由插件经 `Zotero.HTTP` 调微软（默认 Edge 免费端点，可切 Azure）。

## 当前进度（M1 已完成 ✅）

插件骨架 + Vault 发现/选择 + 全量同步 + 笔记模板，位于 [`zotero-obsidian-sync/`](zotero-obsidian-sync/)：

- 设置面板（Zotero 偏好页）：自动发现 obsidian.json 中的 Vault / 手动路径 / 根目录 / 测试写入权限 / 立即全量同步
- 工具菜单「同步全部文献到 Obsidian」
- 分类层级镜像（含嵌套分类、未分类目录）
- 笔记：文件名=文献题目（非法字符清洗、同名冲突加 item key）；frontmatter 记录 title / 第一作者 / 最后作者 / 全部作者 / DOI / 分类 / item key / 链接
- 受管区（`%% zotero-meta %%`、`%% zotero-annotations %%`）：更新时整块重建，用户手写内容与用户自定义 frontmatter 键原样保留
- 状态文件：`<Zotero 数据目录>/zotero-obsidian-sync/state.json`（item key → 笔记路径映射）
- 原子写（IOUtils tmpPath）、重复同步幂等（二次运行 0 更新）

## 开发

```bash
cd zotero-obsidian-sync
npm install
npm test        # 类型检查 + 构建 + 单元测试 + 端到端冒烟测试
npm run xpi     # 产出 zotero-obsidian-sync.xpi
```

### 手动安装测试

1. `npm run xpi`
2. Zotero → 工具 → 插件 → 齿轮 → Install Plugin From File → 选择 `zotero-obsidian-sync.xpi`
3. Zotero 设置 → 左侧找到「Obsidian 同步」→ 选择/输入 Vault 路径 →「测试写入权限」→「立即全量同步」
4. 或：工具菜单 →「同步全部文献到 Obsidian」

## 下一步（按设计文档）

- M2：事件增量（新增/修改/分类移动）+ 删除确认框 + `.trash` 软删除
- M3：标注同步 + 微软翻译（缓存/重试/批量）
