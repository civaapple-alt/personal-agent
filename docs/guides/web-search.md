# 网页检索扩展

在「设置 → 扩展插件 → pi-web-access」主动安装第三方 Pi 包。安装后通过设置页或 `.env` 配置 Exa、DeepSeek 或 Moonshot 的搜索密钥；具体字段见 [.env.example](../../.env.example)。选择供应商或保留自动选择（Exa → DeepSeek → Kimi），设置页显示安装与配置状态。

安装成功且选定供应商的密钥已配置后，PA 为 Main 和子代理的后续会话显式装配搜索工具。新配置不改变已经启动的会话；无安装或无密钥时不会自动安装或装配。搜索结果在运行记录中展示来源，点击链接会打开外部网站。

可以在设置页测试供应商；该测试会产生真实网络请求。搜索扩展本身及供应商的配置详见 [pi-web-access 项目文档](https://github.com/nicobailon/pi-web-access)。
