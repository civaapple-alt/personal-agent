---
id: task-settings-shell-nav
type: task-spec
status: done
title: "Settings shell with persistent left nav"
parent: module-web
depends-on: []
tags: [web, settings, sidebar, navigation]
---

## Goal

Replace the sidebar footer popup「工作台菜单」with a dedicated Settings shell: clicking 设置 replaces the whole left rail with a persistent settings nav; leave via「返回工作台」to restore Projects / Repositories.

## Product

Confirmed:
- Shell mode **A**: entering settings replaces the entire sidebar with settings navigation + top「返回工作台」.
- Migrate today’s popup destinations into that nav.
- Split former `SettingsView` underline **Tabs** into **separate nav items** (one capability per nav entry; no shared tab strip for those capabilities).

Settings-shell left nav (order):
1. 返回工作台 → last workbench route (`projects` / `repo-chats` / `customizations` fallback `#/projects`)
2. 资料空间 → `#/deliverables` (existing Spaces UI)
3. 工作区 → `#/materials`
4. 组织 → `#/organizations`
5. Agent 底座 → `#/settings/base`
6. 扩展插件 → `#/settings/extensions`
7. 运行配置 → `#/settings/config`
8. 技能 → `#/settings/skills`
9. 运行洞察 → `#/settings/insights`
10. 已归档 → `#/settings/archived`
11. 超管控制台 → `#/admin` (super_admin / loopback owner only)
12. Footer action: 切换账号 / 退出登录 (unchanged semantics)

Additional product rules:
- Drop Settings「全部」combined section; `#/settings` redirects to `#/settings/base`.
- Shell chrome is **route-driven**: any of `{deliverables, materials, organizations, settings, admin}` shows the settings sidebar (so workbench top「资料空间」also lands in shell chrome). Workbench chrome for `{projects, chats, customizations}`.
- Remove footer popup menu entirely; footer primary control becomes 设置 (enters `#/settings/base`) while in workbench mode.
- Collapsed rail: 设置 icon still enters shell; shell collapsed rail keeps icons for the same nav items + 返回.

## Design

- **Web only** (`apps/web`): no server/contract changes.
- `Sidebar.tsx`: branch on shell vs workbench; extract settings nav list (labels, badges for workspace/org counts, runtime badge on 底座 or 运行配置).
- `SettingsView.tsx`: remove `Tabs` / `CATEGORY_TABS` / `all` aggregation; render only the active section’s body; keep PaneHeader title/subtitle per section.
- `hashRouter.ts`: keep existing hashes; map bare `#/settings` → `settings` + `base` (parse or navigate normalize).
- `App.tsx` / store: remember `returnTo` workbench route when entering shell (or derive from last projects/chat ids already in store); 「返回工作台」uses it.
- E2E: update any footer-menu selectors; cover enter shell, switch 组织→工作区 without re-open, return to workbench, settings section deep links.

## Verification

- Manual / Playwright: workbench → 设置 → settings nav; switch among 资料空间/工作区/组织/分节; 超管可见性; 返回工作台 restores Projects sidebar; no footer popup.
- `npm run check` / targeted web tests as applicable; sync `apps/web/SPEC.md` + CHANGELOG.
