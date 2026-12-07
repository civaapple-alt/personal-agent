---
id: task-local-resource-install
type: task-spec
status: done
title: "Install a local plugin or skill directory into Pi user skills"
parent: module-pi-rpc
depends-on: []
references: [submodule-server-server, module-web]
implements: []
covers: []
tags: [pi-rpc, skills, local-install]
---

## Intent

指定一个本机目录，把它全局装进 PA 能发现的 Pi 用户资源。目录可以是 Pi 包、一组 `SKILL.md`，或 Claude 插件（commands / agents / skills）。

## Acceptance

1. Pi 包（`package.json` 的 `pi` 资源，或顶层 `skills` / `prompts` / `extensions` / `themes`）走 `pi install <绝对路径>`，记住原路径。
2. 其他目录：带说明的 `SKILL.md`、command、agent 复制到 `~/.pi/agent/skills/pa-local/<目录名>/`。之后改或删原目录不影响副本。不把整个目录登记成一个空扩展。
3. 只有超级管理员或本机回环所有者可以安装。路径必须是已存在的目录。
4. Customizations 的插件和技能分类可以用这个路径安装，装完刷新清单。卸载不在这次范围内。

## Design

用户确认：技能组和 Claude 插件要与原目录脱钩，用复制而不是快捷方式。

- 这两个目录不是 Pi 包。`pi install` 只会把它们登记成一个扩展，看不到里面的技能。
- 副本放在 Pi 认的 `~/.pi/agent/skills/<技能目录>/SKILL.md`。`source.json` 只记录来源。
- Claude 插件没有对应的 Pi 插件类型。带说明的 command / agent 各自复制成一条技能。
