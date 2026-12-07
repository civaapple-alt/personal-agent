---
id: task-customizations-catalog
type: task-spec
status: done
title: "Categorize Customizations and list every pi list user package"
parent: module-web
depends-on: []
references: [submodule-server-orchestrator]
implements: []
covers: []
tags: [web, customizations, pi-packages]
---

## Intent

Customizations 按分类展示已安装清单：搜索、分类芯片（插件、MCP、技能、子智能体、规则、命令、钩子），各组按来源分组（用户、包名、仓库），长组先显示 5 条再展开。插件必须是 `pi list` 的 User packages，而不是运行时单独合成的 `pi-web-access`。

## Bug

- 观察：页面「pi install」只有 `pi-web-access`。`pi list` 还有 `git:github.com/civaapple-alt/pi-extensions` 与 `git:github.com/backnotprop/pstack`。
- 规格：原先写明只展示 runtime `sourceKind=pi_package`。代码与该句一致，但该句把「已安装的 pi 包」收成了 PA 为网页搜索单独登记的那一项。
- 分类：`wrong`。用户要的安装清单是 `pi list` 的 User packages。
- 根因：`buildRuntimeOverview` 只为 `pi-web-access` 造一条 `pi_package`；另外两个包没有被装配成运行时扩展，所以被滤掉。

## Acceptance

1. 所有者看到 `pi list` 的全部 User packages（短名 + 说明或包 id）；协作者不看到宿主机其他包的安装路径，最多保留不带路径的 `pi-web-access`。
2. 分类芯片切换同一页里的清单。插件、技能、子智能体、命令按来源分组；超过 5 条出现「再显示 N 个」。
3. 子智能体仍可新建和删除个人 Profile；命令行仍可复制 `/` 名；「技能浏览」仍进入设置里的技能页。
4. MCP、规则、钩子只有说明空态，不伪造市场、账号切换或「新建 MCP」。
5. 搜索只过滤当前分类。

## Design

- `parsePiUserPackages` 解析 `pi list` 文本。`buildRuntimeOverview` 增加 `piUserPackages`，与查找 `pi-web-access` 共用同一次 `pi list`。
- 页面用该数组；字段缺失时才回退 `sourceKind=pi_package`，空数组不回退。
- 技能用现有 managed + Pi native 清单，只显示名称和一行说明，不搬设置页的文件预览。
