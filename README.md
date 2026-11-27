# 剑网3万宝楼角色批量关注 & 手机时钟助手

支持 **GitHub Pages 云端托管前端 + 本机电脑作为自动化后端**（兼容 **iOS & Android** 手机 4G/5G 随时远程操作），也支持同一 Wi-Fi 局域网直连。

## 一、部署到 GitHub Pages（适配 `https://github.com/dengzhuofu`）

1. 在 GitHub 上新建一个仓库，名称建议为 **`jx3-wbl-helper`**（Public 公开仓库即可，GitHub Pages 免费；注意 `.gitignore` 已自动排除 `data/` 登录会话与密钥，不会上传你的隐私数据）。
2. 在本机项目目录执行推送：
   ```powershell
   cd C:\Users\alexdeng\.gemini\antigravity\scratch\jx3-wbl-helper
   git init -b main
   git add .
   git commit -m "feat: jx3 wanbaolou helper H5 & automation backend"
   git remote add origin https://github.com/dengzhuofu/jx3-wbl-helper.git
   git push -u origin main
   ```
3. 打开仓库 **Settings → Pages → Build and deployment → Source**，选择 **`GitHub Actions`**。
4. 约 1 分钟后自动部署完成，手机固定云端入口即为：
   - `https://dengzhuofu.github.io/jx3-wbl-helper/`

## 二、本机电脑作为服务器运行（带 HTTPS 穿透与安全密钥）

### 方式 A：公网随时连接（手机 4G/5G 可用，推荐）

1. 首次安装免费的 Cloudflare Tunnel（只需执行一次）：
   ```powershell
   winget install Cloudflare.cloudflared
   ```
2. 启动一键脚本（自动生成并保存访问密钥 `data/server-config.json` + 启动后端 + 打通 HTTPS 隧道）：
   ```powershell
   cd C:\Users\alexdeng\.gemini\antigravity\scratch\jx3-wbl-helper
   .\start-cloud.ps1
   ```
3. 终端会打印一条**一键手机链接**：
   `https://dengzhuofu.github.io/jx3-wbl-helper/?api=https://xxx.trycloudflare.com&token=你的密钥`
   把这条链接发到手机浏览器打开（会自动保存连接设置并清除地址栏里的密钥），就能直接连家里电脑远程登录万宝楼并批量关注！

> 如果使用 **cpolar / SakuraFrp / Natapp** 等国内穿透工具，只需把它们映射指向本机 `3456` 端口并拿到 HTTPS 域名，然后在页面右上角「连接设置」里填入该 HTTPS 地址和密钥即可。

### 方式 B：同一 Wi-Fi 局域网本地直连

```powershell
cd C:\Users\alexdeng\.gemini\antigravity\scratch\jx3-wbl-helper
npm start
```

手机连接同一 Wi-Fi，直接打开终端打印的 `http://192.168.x.x:3456` 即可。

## 安全说明

- 万宝楼登录会话存储在电脑本地 `data/browser-profile/`，访问密钥存储在 `data/server-config.json`，两者均已被 `.gitignore` 忽略，**永远不会提交到 GitHub**。
- 使用 `.\start-cloud.ps1` 或设置 `ACCESS_TOKEN` 环境变量后，所有 `/api/*` 接口均强制校验密钥，防止陌生人操作你的万宝楼会话。
