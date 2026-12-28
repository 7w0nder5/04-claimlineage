# ClaimLineage · 给引文保留一份能离线核对的原文

如果文章发布后引用的网页改了，审稿人怎么找到当时那句话？ClaimLineage 保存来源快照，记录引文所在的 UTF-8 字节范围。把导出的 `.clb` 文件交给审稿人，对方在离线环境也能检查原文和引文是否一致。论断是否成立仍需人工判断。

[English](README.md)

同一份日报连续归档 128 次，验证时只对共享对象计算一次摘要，逐份核查长度和引文。不同对象依次读取，避免把整个工作区留在内存中。运行 `node scripts/verify-shared.js` 可测量 128 份快照共享一个 4 MiB 对象时五次验证的中位耗时。导出前先计算元数据与 base64 编码后的总大小，超过 64 MiB 时无需读取正文。

用 `node --test tests/batch.test.js` [复核大文件](tests/batch.test.js)。在超过 1 MiB 的中英混排原文中，分别核对 63、64、65 条引文，跨过批量搜索的切换点。重复末条引文和移动一个字节会分别触发歧义与位置错误。

## 两分钟体验

只需要 Node.js 20 或更高版本，无运行时依赖，也不需要安装步骤。

```sh
node packages/cli/src/cli.js init demo --name "示例调查"
node packages/cli/src/cli.js import examples/source.txt --workspace demo
node packages/cli/src/cli.js list --workspace demo
```

复制 `list` 输出的快照 ID，再用来源中仅出现一次的原文创建论断：

```sh
node packages/cli/src/cli.js claim add --workspace demo --snapshot <snapshot-id> --statement "存档可保留论断引用的原始证据。" --quote "Archived sources preserve the exact evidence used by a claim."
node packages/cli/src/cli.js verify --workspace demo
node packages/cli/src/cli.js bundle export demo.clb --workspace demo
node packages/cli/src/cli.js bundle verify demo.clb
```

启动本地网页界面：

```sh
node packages/cli/src/cli.js serve --workspace demo
```

打开命令输出的本机地址。服务只监听 `127.0.0.1`，每次启动生成新的会话令牌，不包含分析脚本、Cookie 或远程资源。

选项只适用于明确列出该选项的命令形式。`init`、`bundle verify` 与 `bundle import` 使用各自的位置路径参数；如果额外提供 `--workspace`，命令会报错，不会静默忽略。

## 核对引文的起止位置

用示例第一句建一条论断，再导出 `.clb` 交给另一位读者。把这句话前面的内容换成中文时，要按 UTF-8 字节数重新定位。一个汉字通常占多个字节。

[原文](examples/source.txt) · [证据模型](packages/core/src/model.js) · [离线包](packages/export/src/bundle.js) · [核验测试](tests/bundle.test.js)

## 给同一条论断补充来源

在网页的 Add evidence 中，先保存另一份来源，再从 Link this quote to 选择已有论断，粘贴引文。回到 Claims 后可按任一来源或引文搜索，展开 Quote in context 查看存档的前后文。标出的字节范围从零开始，末尾位置不计入引文。

命令行中，list 输出的 C 行是论断，S 行是快照。下面把示例文件中的第二句关联到已有论断。把两个占位符换成实际 ID。

~~~sh
node packages/cli/src/cli.js claim link <claim-id> --snapshot <snapshot-id> --quote "A matching digest proves integrity of stored bytes, not truth of the statement." --workspace demo
node packages/cli/src/cli.js list --workspace demo --format json
~~~

每条论断最多关联 100 条引文。同一快照中的同一段文字只能关联一次，核验和导出会保留全部关联。

## 工作流程

1. 初始化工作区，生成版本化元数据和按内容寻址的对象仓库。
2. 导入本地文件、通过本地界面上传文件，或显式抓取一个公开 HTTP/HTTPS 资源。
3. 输入论断与精确引文；引文必须在 UTF-8 快照中只出现一次。
4. 校验全部 SHA-256、字节长度和引文选择器；同一快照有至少 64 条不同引文时，每批共用一次扫描，单批索引最多 65,537 个节点。重叠出现的原文也会计入重复匹配。
5. 比较本地原文件与快照，发现来源漂移但不改写存档。
6. 导出确定性的 `.clb` 证据包；绝对本地路径不会进入证据包。

## 可靠性边界

- 工作区和输出文件均不覆盖已有内容。
- 元数据写入使用互斥锁、恢复日志、临时文件、同步和原子重命名；证据包先在暂存工作区中完成写入与校验，再发布到目标位置。
- 每次重定向都会重新校验协议并重新解析地址；任一解析结果属于私有、回环、链路本地、保留、文档或组播地址时立即停止。
- 拒绝 URL 凭据、HTTPS 降级、重定向环、压缩响应、超过 10 MiB 的响应和超过五个不同目标的重定向。
- 证据包拒绝缺失、损坏、格式错误或未引用的对象，并限制为 64 MiB。
- 本地网页写请求要求会话令牌、精确 Host 和精确 Origin。
- 网页 JSON 请求体必须是严格 UTF-8，大小上限为 64 KiB。

完整说明见[安全模型](docs/spec/security.md)。这些机制验证内容完整性，不验证作者身份、来源真实性、事实正确性或文件安全性。

## 开发与验收

```sh
npm test
npm run check
npm run test:coverage
npm run test:coverage:gate
```

测试覆盖规范化 JSON、UTF-8 与字节序标记、精确引文、引用完整性、对象篡改、并发写入锁、来源漂移、确定性导入导出、网络地址策略、重定向、体积与编码限制、命令行退出码以及网页安全边界。CI 在 Linux、Windows、macOS 的 Node.js 20 和 24 上运行。

详细资料：

- [命令行参考](docs/CLI.md)
- [数据模型](docs/spec/data-model.md)
- [证据包格式](docs/BUNDLE_FORMAT.md)
- [长期路线图](docs/ROADMAP.md)
- [贡献说明](CONTRIBUTING.md)

退出码 `0` 表示操作成功或已确认来源未变化，`1` 表示来源已变化，`2` 表示输入或操作无效，`3` 表示来源无法检查。

## 许可证

[MIT](LICENSE)


---

[全部项目](https://github.com/7w0nder5)　·　[持续集成](https://github.com/7w0nder5/04-claimlineage/actions)
