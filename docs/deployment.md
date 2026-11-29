# 部署说明

起始页支持三种运行方式：Docker 单容器、单二进制、源码运行。三种方式使用同一套数据目录结构，可互相迁移。

从 git 仓库安装插件需运行环境提供 `git`；Docker 镜像已内置 `git` 与 `ca-certificates`。

## 1. Docker 单容器（推荐）

### 构建镜像

```bash
docker build -f docker/Dockerfile -t startpage:latest .
```

### 运行

```bash
docker run -d \
  --name startpage \
  -p 8787:8787 \
  -v "$PWD/data:/data" \
  -e STARTPAGE_PASSWORD="你的访问密码" \
  startpage:latest
```

访问 `http://<主机>:8787`。

### Docker Compose

```bash
cp -n docker-compose.yml.example docker-compose.yml
docker compose up -d
```

`docker-compose.yml` 将服务发布到宿主机端口 `8787`，并将数据目录挂载到 `./data`。

### 说明

- 容器入口以 root 启动，自动修正 `/data` 属主后降权为 `node` 用户（UID 1000）运行，绑定挂载无需手动 `chown`。
- 数据目录 `/data` 为唯一持久卷；镜像内置健康检查，探测 `/api/health`。
- 镜像内置 `git` 与 `ca-certificates`，无需额外安装即可从仓库安装插件。
- 无需额外安装 Node.js 运行环境。

## 2. 单二进制

```bash
pnpm install
pnpm build
pnpm build:binary        # 生成 dist/startpage
```

```bash
STARTPAGE_PASSWORD="你的访问密码" ./dist/startpage
```

二进制内嵌前端静态资源，无需额外文件；数据目录默认为当前目录下的 `data/`。二进制不内嵌 `git`，从仓库安装插件需系统已安装 `git`。

- 构建脚本会调用 Node SEA（Single Executable Application）流程，要求 Node.js 22 及以上。
- 可用 `node scripts/build-binary.mjs --verify` 在构建后自动做一次健康检查与首页冒烟。
- macOS 上注入后需重新签名：`codesign --sign - dist/startpage`。

## 3. 源码运行

```bash
pnpm install
pnpm build
STARTPAGE_PASSWORD="你的访问密码" node dist/server.mjs
```

开发模式：

```bash
pnpm dev
```

开发模式前端由 Vite 提供（`http://127.0.0.1:5173`），`/api` 反向代理至服务端 `8787`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | 数据目录 |
| `STATIC_DIR` | `./dist/web` | 前端静态资源目录；二进制模式下缺失时读取内嵌资源 |
| `STARTPAGE_PASSWORD` | 空 | 访问密码，设置后强制鉴权；可通过系统层「恢复」页修改 |
| `STARTPAGE_AUTH` | 空 | 设为 `off` 关闭鉴权 |
| `STARTPAGE_TRUST_PROXY` | 空 | 设为 `1` 时使用代理提供的客户端 IP 和协议；不影响端口访问 |

## 反向代理

可直接通过 `http://<主机>:8787` 访问。使用反向代理时，无需保留原始 `Host` 或添加 `X-Forwarded-*` 请求头；启用密码后，代理需正常转发会话 Cookie。

Caddy 示例：

```
start.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Nginx 示例：

```nginx
server {
    listen 443 ssl;
    server_name start.example.com;

    location / {
        proxy_pass http://127.0.0.1:8787;
    }
}
```

仅当所有请求均经过可信代理，且代理覆盖客户端传入的转发头时，可设置 `STARTPAGE_TRUST_PROXY=1`：服务将使用 `X-Forwarded-For` 按客户端 IP 限制登录频率，并根据 `X-Forwarded-Proto` 为 HTTPS 会话设置 `Secure` Cookie。

## 数据与备份

数据全部位于 `DATA_DIR`：

```
data/
  state.json      # 插件列表（含安装来源）、设置数据（含上传文件）、导航数据
  auth.json       # 密码散列与会话密钥
  plugins/        # 插件资源（远程镜像与仓库拉取）
  icons/          # 图标缓存
  settings-assets/ # 上传的壁纸和标签页图标，须随数据目录备份
  plugin-storage/ # 插件私有数据（不进入设置包）
```

- 备份：直接复制整个数据目录；或在系统层「数据」页导出 JSON 配置包。插件私有数据仅随数据目录整体备份，不进入设置包。
- 升级时，已上传的壁纸和标签页图标自动迁移到 `settings-assets/`，无需重新上传。不要将此目录映射为公开静态目录，也不要强制共享缓存首页 HTML。设置包和全量配置包均包含图片原始内容；第三方上传字段仍按原格式内嵌。
- 迁移：导入配置包，或在目标实例挂载同一数据目录。
- 恢复：「恢复」页可进入安全模式（仅系统层与基础层插件）后修复配置。

## 安全建议

- 公网部署必须设置 `STARTPAGE_PASSWORD`，并置于 HTTPS 反向代理之后。
- 内置插件、远程插件与仓库插件均以同源脚本执行，仅从可信来源安装插件。
- 从 git 仓库安装时，服务端只读取并保存入口文件，不执行插件代码。
- 图标代理会访问远程地址，允许内网地址以支持内网图标；不要将服务端口直接暴露到不可信网络。
