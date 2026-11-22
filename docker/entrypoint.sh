#!/bin/sh
# 容器入口：以 root 启动时修正数据卷属主后降权运行，避免宿主机绑定目录权限不一致。
set -e

if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  chown -R node:node /data 2>/dev/null || true
  exec su-exec node "$@"
fi

exec "$@"
