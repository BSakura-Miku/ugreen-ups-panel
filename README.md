# <img src="frontend/src/assets/us3000-logo.png" width="32" height="32" alt=""> US3000 电力监控

**简体中文** · [English](README.en.md) ｜ [安装](#安装前提) · [更新](#更新) · [校准](#网页功率校准)

绿联 US3000 UPS 第三方监控面板，支持在 Linux NAS 上用 Docker 部署。采集器只读监听 USB 通信，断电保护和关机仍由 NAS 负责。

![电力概览显示适配器经 US3000 向 NAS 供电，电池电量为 95%，四节电芯压差为 4 mV，右侧为今日用电及费用估算](docs/assets/dashboard-demo.png)

<details>
<summary>用电分析 · 近 12 个月</summary>

![近 12 个月市电用电量柱状图和明细表，3 月、8 月和 12 月的柱子带有斜纹](docs/assets/energy-demo.png)

</details>

<details>
<summary>电池与供电 · 电芯电压与相对容量</summary>

![四节电芯电压、4 mV 压差和相对容量参考，展开的放电记录列出了估算能量、平均负载和覆盖率](docs/assets/battery-demo.png)

</details>

<details>
<summary>硬件档案 · 机身尺寸与接口</summary>

![US3000 机身尺寸、四节电芯布局和侧面接口示意图，下方列出供电方式、兼容机型和核心器件](docs/assets/hardware-demo.png)

</details>

## 主要功能

- **实时监控**　供电状态、剩余电量、输入输出电压和电芯压差
- **用电分析**　用电日历、同期对比和电费估算
- **电池记录**　供电时长、放电量估算和相对容量
- **历史趋势**　一年趋势图、事件时间轴和 CSV 导出
- **设备管理**　功率校准、诊断和采集器更新

## 安装前提

- UPS 连接到 Linux NAS，宿主机具备 systemd、Python 3.10+、curl、tar、Docker 和 Compose v2 或更新版本。
- 内核支持 usbmon，并可提供 `/dev/usbmonN`。
- 原有 NUT/系统 UPS 驱动已连接 US3000，并持续读取完整的私有 `0x71` 报告。

镜像支持 `linux/amd64` 和 `linux/arm64`；目前实机验证仅覆盖一台 x86_64 NAS 与 US3000，ARM 仅完成容器运行验证。

常规监控和校准接口没有内置登录验证，请仅在可信局域网使用。可选的采集器网页更新功能需要单独的管理密钥。

## UGOS Pro 三步安装

以下以 **绿联 DXP4800 Plus + 绿联 US3000 UPS + UGOS Pro** 的实测环境为例。先通过 USB 将 UPS 连接到 NAS，确认系统能够识别 UPS，并在应用中心安装 **Docker**。

### 1. 启用 SSH

打开【控制面板 → 终端机】，勾选 **SSH 启用**，端口默认 `22`，点击【应用】。

![UGOS Pro：在控制面板的终端机页面启用 SSH](docs/assets/ugos-pro-enable-ssh.png)

### 2. 连接终端，安装采集器

在电脑上打开终端，用 NAS 管理员账号连接；将 `用户名`、`NAS_IP` 和端口替换为自己的设置：

```sh
ssh 用户名@NAS_IP -p 22
```

登录后执行以下**首次安装**命令。这里假设 `docker` 共享文件夹位于 `/volume1/docker`，请按实际路径修改，并确保账号有该文件夹的写入权限：

```sh
mkdir /volume1/docker/ugreen-ups-panel &&
curl -fL https://codeload.github.com/BSakura-Miku/ugreen-ups-panel/tar.gz/refs/heads/main -o /tmp/ugreen-ups-panel.tar.gz &&
tar -xzf /tmp/ugreen-ups-panel.tar.gz --strip-components=1 -C /volume1/docker/ugreen-ups-panel &&
cd /volume1/docker/ugreen-ups-panel &&
sudo sh scripts/install-collector.sh
```

安装器会核对新鲜遥测、实际运行的源码身份，以及采集器是否接通指定校准文件；成功输出包含 `fresh UPS telemetry verified` 和配置检查结果。新版采集器同时确认配置目标身份，旧版只能核对内容并提示路径身份尚未确认。脚本会自动安装并启用采集器、准备 `data` 目录；原有 UPS 服务保持运行。

### 3. 创建 Docker 项目

打开【Docker → 项目 → 创建项目】：

- **项目名称**：`ugreen-ups-panel`
- **存放路径**：选择第二步的同一目录，即 `共享文件夹/docker/ugreen-ups-panel`。
- **Compose 配置**：粘贴下面内容，也可导入该目录中的 [`docker-compose.yaml`](docker-compose.yaml)。

```yaml
services:
  panel:
    image: bsakuramiku/ugreen-ups-panel:latest
    user: "0:0" # 兼容部分 NAS 的 data 目录权限；非 root 运行方式见下文
    restart: unless-stopped # NAS 重启后自动启动，手动停止后保持停止
    ports:
      - "9086:8080" # 访问 NAS_IP:9086；更换访问端口只改左侧
    volumes:
      # 宿主机采集器输出，只读挂载给面板
      - /run/ugreen-ups-panel:/run/ugreen-ups-panel:ro
      # 历史数据库保存在当前目录，更新容器时保留
      - ./data:/data
```

示例使用 `user: "0:0"` 兼容部分 NAS 数据目录的写入权限；原因、权限影响及非 root 替代步骤见[容器用户与数据目录权限](#容器用户与数据目录权限)。

勾选【创建完成后立即运行】，点击【立即部署】，等待镜像下载并启动。

![UGOS Pro：创建 Docker 项目，选择目录并填写 Compose 配置](docs/assets/ugos-pro-docker-project.png)

最后在浏览器打开 **`http://NAS_IP:9086`**，将 `NAS_IP` 替换为 NAS 的局域网地址。

采集器首次安装成功后会自动运行并启用开机自启。

## 更新

升级到 v0.15.0 建议同时更新面板和采集器。先[备份数据库和校准配置](docs/architecture.md#备份与维护)。

已启用[网页更新](docs/collector-update.md)的用户，可在 **设备管理 → 版本与更新** 用管理密钥更新采集器。面板镜像仍通过 Docker 更新，[宿主更新服务](docs/collector-update.md#更新宿主更新服务)单独升级。

也可在 NAS 上运行以下命令。请替换部署路径，使用自定义项目名时给每条 Compose 命令加上 `-p 原项目名`。

```sh
(
  set -eu
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT
  curl -fL https://codeload.github.com/BSakura-Miku/ugreen-ups-panel/tar.gz/refs/tags/v0.15.0 -o "$tmp_dir/source.tar.gz"
  tar -xzf "$tmp_dir/source.tar.gz" --strip-components=1 -C "$tmp_dir"
  sudo sh "$tmp_dir/scripts/install-collector.sh" --data-dir /volume1/docker/ugreen-ups-panel/data
  sudo docker compose -f /volume1/docker/ugreen-ups-panel/docker-compose.yaml pull
  sudo docker compose -f /volume1/docker/ugreen-ups-panel/docker-compose.yaml up -d
)
```

升级后检查运行版本、校准状态和历史记录。回退旧版采集器时，需[恢复兼容的校准配置](docs/calibration.md#升级与回滚)。

## 网页功率校准

功率估算默认关闭。准备好智能插座或功率计，打开 **设备管理 → 功率校准**。

1. 确认适配器输入电压（12、19 或 20 V）。12 V 适配器请选择 `custom`。
2. 保持外部供电、未充电且负载稳定，采样 30 秒，填入同期交流功率（W）。
3. 保存并等待采集器确认生效。回充补偿可等 UPS 自然充电时再校准，未校准的系数留空。

## 配置与数据

- 在 `docker-compose.yaml` 中修改端口或镜像版本后，运行 `docker compose up -d`。
- 历史数据和校准配置分别保存在 `./data/history.sqlite` 和 `./data/calibration.json`。备份时请保留整个 `data` 目录。
- [历史数据](docs/STORAGE.md)按 10 秒、分钟和天汇总，分别保留 7 天、90 天和 365 天。

<a id="non-root"></a>

## 容器用户与数据目录权限

Compose 默认以容器内的 root 用户运行，方便写入 NAS 上的 SQLite 文件。仅挂载必要目录，采集快照保持只读。无需特权模式、USB 设备映射或 `docker.sock`。

<details>
<summary>切换容器用户及调整已有数据目录权限</summary>

以下命令使用原项目目录。若曾在 UGOS 或命令行指定项目名，所有 Compose 命令都要加上 `-p 原项目名`。

要改用 root，在 `panel` 下设置 `user: "0:0"`，运行 `sudo docker compose up -d --force-recreate panel` 即可。

要改用镜像默认用户 `10001:10001`，先备份已有数据并核对挂载路径。

```sh
cd /volume1/docker/ugreen-ups-panel
sudo docker compose config
```

找到 `target: /data` 对应的 `source`，将下方 `ups_panel_data_dir` 设为该实际路径，并按需修改 `cd` 路径。将 `panel` 的 `user` 改为 `"10001:10001"` 或删除该设置。

以下命令会短暂停止面板，只调整数据目录和指定文件的权限，然后重建面板。若检查失败，请先核对路径、文件类型和符号链接。

```sh
(
  set -eu
  cd /volume1/docker/ugreen-ups-panel
  ups_panel_data_dir=/volume1/docker/ugreen-ups-panel/data
  sudo test -d "$ups_panel_data_dir"
  sudo test ! -L "$ups_panel_data_dir"
  for ups_panel_file in history.sqlite history.sqlite-wal history.sqlite-shm calibration.json; do
    sudo test ! -L "$ups_panel_data_dir/$ups_panel_file"
    if sudo test -e "$ups_panel_data_dir/$ups_panel_file"; then
      sudo test -f "$ups_panel_data_dir/$ups_panel_file"
    fi
  done
  sudo docker compose stop panel
  sudo chown 10001:10001 "$ups_panel_data_dir"
  sudo chmod 0750 "$ups_panel_data_dir"
  for ups_panel_file in history.sqlite history.sqlite-wal history.sqlite-shm calibration.json; do
    if sudo test -f "$ups_panel_data_dir/$ups_panel_file"; then
      sudo chown 10001:10001 "$ups_panel_data_dir/$ups_panel_file"
      sudo chmod 0640 "$ups_panel_data_dir/$ups_panel_file"
    fi
  done
  sudo docker compose up -d --force-recreate panel
)
```

如 NAS 另有 ACL 限制，请确认该用户有权读写数据目录。不要使用 `chmod 777` 或递归修改共享文件夹权限。

</details>

## 没有数据时

打开 **设备管理 → 运行诊断**，检查私有报文、NUT 查询和历史写入。即使 NUT 可以显示电量，也要确认驱动持续读取完整的 `0x71` 报告。

在 NAS 的采集器安装目录运行只读自检。

```sh
cd /opt/ugreen-ups-panel/current
sudo python3 -m ups_panel.doctor
```

如需查看日志，请替换实际部署路径和项目名，分享前移除设备标识。

```sh
journalctl -u ugreen-ups-collector.service -n 50 --no-pager
docker compose -f /volume1/docker/ugreen-ups-panel/docker-compose.yaml logs --tail 50
```

## 更多文档

- [用电统计](docs/energy-usage.md) · [电芯与放电](docs/battery-observation.md) · [相对容量](docs/battery-capacity.md)
- [架构与数据流](docs/architecture.md) · [协议字段](docs/fields.md) · [功率校准](docs/calibration.md)
- [采集器网页更新](docs/collector-update.md) · [诊断与原始观察](docs/diagnostics.md) · [硬件资料](docs/hardware.md) · [验证范围](docs/validation.md) · [更新记录](CHANGELOG.md)
- [开发与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md)

## 参考与致谢

感谢 [cktk/ugreen-ups](https://github.com/cktk/ugreen-ups) 分享 US3000 USB HID 协议研究。

宿主机采集接口依据 [Linux usbmon 文档](https://docs.kernel.org/usb/usbmon.html)。

## 许可证

原创源码使用 [MIT 许可证](LICENSE)。第三方依赖保留各自许可，见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)；产品名称、商标和第三方素材归各自权利人所有。
