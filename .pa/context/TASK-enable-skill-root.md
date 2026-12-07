---
id: task-enable-skill-root
type: task-spec
status: done
title: "Enable a market item whose directory is itself a skill"
parent: module-pi-rpc
depends-on: []
references: []
implements: []
covers: []
tags: [pi-rpc, marketplace]
---

## Bug

分类：`right`。规格已要求「添加」复制该插件的技能。`review` 的详情能看到技能，点「添加」却报「没有可启用的技能、命令或子智能体说明」。

观察：`skills-cursor/review` 只有根上的 `SKILL.md`。收集链接时从子项往下走，并把名为 `SKILL.md` 的文件跳过，所以链接为空。

预期：这种目录本身就是一项技能，添加后复制进 `pa-local/<市场>/<插件>/`，来源之后再改不影响副本。
