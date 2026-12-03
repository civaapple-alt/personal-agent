---
id: task-collapsed-settings-rail
type: task-spec
status: done
title: "Collapsed sidebar: one Settings icon instead of settings submenus"
parent: module-web
depends-on: [task-collapsed-sidebar-tooltips]
tags: [web, sidebar, ux, settings]
---

## Goal

On the collapsed icon rail, stop exposing every settings-shell submenu as its own icon; keep a single「设置」entry.

## Product

Confirmed: collapsed settings shell rail should not list 资料空间 / 工作区 / 组织 / Agent 底座 separately. Keep 展开、返回工作台、设置（+ 超管）.

## Design

Landed in `Sidebar.tsx` shellMode collapsed branch; CHANGELOG updated.
