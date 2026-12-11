# X 兴趣雷达

把 xarchive 导出的 X 收藏整理成兴趣总览、可搜索的收藏库和项目机会清单。你可以修改收藏分类和机会评分，再把分析导出为 Markdown 或 JSON。

## 在本地运行

安装 Node.js 24.12 或更新版本。在项目目录中运行以下命令，再打开终端显示的地址。

```bash
npm ci
npm run dev
```

## 导出并导入收藏

1. 在电脑上下载 [xarchive](https://github.com/sytelus/xarchive)。在 Chrome 打开 `chrome://extensions/`，启用「开发者模式」，选择「加载已解压的扩展程序」，然后选中 xarchive 目录。
2. 登录并打开 X，在 xarchive 中点击 **Full refresh**。扫描结束后点击 **Download combined archive**，保存 JSON 文件。雷达支持 xarchive 版本 2 和 3。
3. 打开 X 兴趣雷达的「导入收藏」。点「选择 JSON 文件」，或把文件拖到导入区域。导入完成后会进入「兴趣总览」。
4. 在「收藏库」搜索正文、作者、标签或链接，也可按主题、语言和作者筛选。展开「分类依据」可查看主分类和各标签的匹配理由。在「机会清单」查看每项评分的依据并手动修改。

想先试用的话，可以在「导入收藏」下载示例 JSON，再导入该文件。

## 更新收藏与导出分析

再次在 xarchive 完成 **Full refresh** 或 **Quick update** 后下载合并档案，并从雷达的「数据管理」选择新 JSON。雷达按推文 ID 增量合并，保留手动调整的分类和评分。「本次导入」会显示新增、更新、未变和跳过的数量。

在「数据管理」下载 Markdown 汇总或 JSON 分析包。JSON 包含收藏正文、作者和链接，分享前可先查看内容。需要删除此浏览器里的收藏、分析结果和手动调整时，从「数据管理」选择「清空本地数据」。

导入和分析在浏览器内完成，数据保存在当前浏览器的 IndexedDB 中。页面加载后，断网仍可导入、搜索、调整评分和导出。离线重新打开页面取决于浏览器是否缓存了网站文件。请保留 xarchive 的原始 JSON，以便更换设备、网址或清除浏览器站点数据后重新导入。

## 本地校验与构建

```bash
npm run --silent verify:archive -- "/path/to/archive.json"
npm test
npm run build
```

校验命令只读取指定文件，输出成功解析的记录数、唯一推文 ID 数、跳过数和致命错误数。构建后的静态网站位于 `dist/`。

## 部署到 GitHub Pages

1. 在 GitHub 仓库的 **Settings → Pages** 中，将 **Build and deployment → Source** 设为 **GitHub Actions**。
2. 推送到 `main` 后，**Deploy to GitHub Pages** 工作流会运行测试、构建并发布 `dist/`。也可在 **Actions** 页面手动运行。
3. 部署成功后，打开 **Settings → Pages** 中的网站地址。用同一个地址访问，即可继续使用该浏览器已保存的数据。

把你的 xarchive JSON 留在仓库目录之外，打开网站后再从浏览器导入。
