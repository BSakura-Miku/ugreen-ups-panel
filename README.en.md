# <img src="frontend/src/assets/us3000-logo.png" width="32" height="32" alt=""> UGREEN US3000 Power Monitor

[简体中文](README.md) · **English** | [Install](#prerequisites) · [Update](#update) · [Calibration](#web-power-calibration)

Use your browser to monitor a UGREEN US3000 connected to a Linux NAS. See the current power path, battery charge and voltage spread across four cells. After an outage, check how long the battery powered your NAS and how much charge it used.

A Linux host collector uses usbmon to passively observe the existing UPS driver's traffic. Docker Compose runs the web dashboard. **The NAS's own UPS service retains control of power-loss protection and shutdown.**

![Power overview showing the adapter powering the NAS through the US3000, 95% charge, a 4 mV cell spread, and today's estimated electricity use and cost](docs/assets/dashboard-demo.png)

*Screenshots show the main branch with simulated data, example calibration settings and an electricity rate. Power estimation is off by default. The interface and detailed documentation are primarily in Simplified Chinese.*

<details>
<summary><strong>Energy analysis</strong> · View 12 months of electricity use, recording coverage and cost</summary>

March and April show similar totals, but March has a gap in the record. Hatched bars indicate less than 99.5% coverage. Select a month in the table to open its calendar and check which hours are missing.

![Monthly grid electricity use and costs, with hatched bars for March, August and December](docs/assets/energy-demo.png)

</details>

<details>
<summary><strong>Battery and power</strong> · Inspect four cell readings and compare three discharges</summary>

As charge fell from 90% to 80%, the first qualifying discharge delivered an estimated 4.28 Wh. The last three discharges under similar loads had a median of 4.18 Wh, or **97.7%** of that baseline. This ratio cannot tell you how much of the original battery capacity remains.

![Four cell voltages, a 4 mV spread and a relative capacity comparison with estimated energy, average load and coverage for each discharge](docs/assets/battery-demo.png)

</details>

## Features

| View | What you can do |
| --- | --- |
| Power overview | Check external power, charging and battery operation. Compare up to a year of charge, voltage and power trends with supply changes. Export averages, minima and maxima as CSV. |
| Energy analysis | Open a month from the 12-month view, then select a day to see hourly average power. Compare equivalent periods and estimate costs using the rate in effect each day. |
| Battery and power | Review start and end charge, observed duration and estimated discharge energy for each session. Expand nearby trends and events. Inspect cell voltage spread, recent discharges and archived capacity baselines. |
| Device management | Calibrate power step by step. Check private USB reports, NUT and history writes separately. Download filtered diagnostics. With the optional host updater, install or roll back collector releases. |

**Reading the numbers**

- [Electricity statistics](docs/energy-usage.md) use Beijing time (UTC+08:00). The AC input estimate includes adapter losses, the UPS itself and recharging. Gaps stay blank and battery discharge is counted separately. The high-coverage daily average includes only completed days with at least 99.5% coverage.
- [Cell voltage guidance](docs/battery-observation.md) requires 30 minutes of continuous standby and at least 2 minutes in the same voltage band. Discharge energy estimates require a separate battery gain. [Relative capacity](docs/battery-capacity.md) compares observations within one calibration period and cannot establish factory state of health (SOH).
- [Diagnostics](docs/diagnostics.md) can plot and export raw A/B bytes. Their meaning remains unverified, so the dashboard assigns neither temperature units nor sensor locations.

This community project is independent of UGREEN and has no manufacturer certification.

## Prerequisites

- A Linux NAS connected to the UPS, with systemd, Python 3.10+, curl, tar, Git, Docker, and Compose v2.
- A kernel with usbmon support and working `/dev/usbmonN` devices.
- An existing NUT/system UPS driver connected to the US3000 and continuously reading complete private `0x71` reports.

Images support `linux/amd64` and `linux/arm64`. Real hardware validation covers one x86_64 NAS and US3000; ARM validation covers container operation only.

General telemetry and calibration APIs have no built-in login. Use them only on a trusted LAN. Optional collector update actions require a separate management key; use HTTPS when accessing them across networks.

## Install

On the **Linux NAS connected to the UPS**, choose a directory on persistent storage and run:

```sh
git clone https://github.com/BSakura-Miku/ugreen-ups-panel.git
cd ugreen-ups-panel
sudo sh scripts/install-collector.sh && docker compose up -d
```

The installer sets up the host collector and prepares the data directory. It verifies fresh telemetry, the source identity of the running collector, and access to the intended calibration configuration. New collectors also report the configuration target identity; older collectors can only confirm matching content and retain an explicit unverified-path notice. Compose automatically pulls the [Docker Hub image](https://hub.docker.com/r/bsakuramiku/ugreen-ups-panel); no local build is required.

The default [`docker-compose.yaml`](docker-compose.yaml) sets `panel.user` to `"0:0"` for compatibility with data-directory permissions on some NAS systems. See [container user and data-directory permissions](#container-user-and-data-directory-permissions) for the reason, implications, and non-root alternative.

Open `http://NAS_IP:9086`, replacing `NAS_IP` with your NAS's LAN address.

Successful installation starts the collector and enables it at boot.

## Update

**When upgrading to v0.15.0, update both the dashboard image and the host collector for the full set of improvements.** Existing history and calibration settings carry over. If you already use web updates, you can keep a compatible host updater. See the [changelog](CHANGELOG.md) for earlier releases.

**[Update the collector from the dashboard](docs/collector-update.md) (optional).** Install the separate host updater once and add its local socket-directory mount. Then enter the management key under Device management → Versions and updates to check, install and roll back compatible collector releases. An existing v0.8.0 collector is a supported starting point; dashboard images still update through Docker.

If web updates are already enabled, follow the [update and verification steps](docs/collector-update.md#日常操作) without repeating the initial setup. “检查更新” only checks releases; choose “查看并更新” and then “确认安装此版本” to install. Dashboard, collector, and updater service versions do not need to match.

Web updates replace only the collector. To enable the new local-source checks, runtime-identity checks and calibration preflight, [update the host updater service itself](docs/collector-update.md#更新宿主更新服务) from the command line. Older updater services remain compatible, but the page explicitly reports that full preflight is unavailable. After installation, check installed source, the running version, calibration readiness and history writes separately.

The following is the manual alternative. Complete diagnostics need a v0.8.0 or newer host collector. Follow the [backup instructions](docs/architecture.md#备份与维护) first. Replace the paths below with your existing deployment path and keep the original Compose project name; add `-p original-project-name` consistently if you previously set a custom name. Temporary source files are removed afterward; existing `data` and `docker-compose.yaml` are retained. Older collectors remain compatible with existing telemetry; new environment, version, and some system fields display as unknown.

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

The default image is `bsakuramiku/ugreen-ups-panel:latest`; see [release notes](https://github.com/BSakura-Miku/ugreen-ups-panel/releases). Older collectors cannot read the new calibration format. A rollback also requires a compatible configuration; see [calibration upgrades and rollback](docs/calibration.md#升级与回滚).

## Web power calibration

Open **设备管理 → 功率校准** to view the active configuration, coefficients, and formulas. The assistant offers these steps:

1. **Confirm the adapter voltage.** The page suggests `12/19/20 V` from the adapter input reading, but requires your confirmation. UPS output voltage is not used for this selection.
2. **Calibrate the AC baseline.** With stable external power and no charging, collect 30 seconds of telemetry, then enter the matching AC reading in watts from your smart plug or power meter. This step can be saved on its own to enable estimates while not charging.
3. **Add charging compensation later.** When the UPS naturally enters charging mode, collect another window and enter its matching AC reading. Leave uncalibrated charging and battery coefficients empty.

Each window needs at least 12 distinct readings. Missing data, mode changes, or more than 10% variation in relevant raw readings require another window. Save the calculated settings and wait for collector confirmation. AC readings are entered manually; the assistant does not connect to HA, switch the plug, or initiate a power interruption.

The default remains `none`; `local-19v-v1` and `custom` are also available. The development preset retains its original 19 V scope and cannot be used for 12 V. Custom AC estimates require input within ±1 V of the selected voltage and use 8-second smoothing. They always remain independently unverified. See [power calibration](docs/calibration.md) for coefficient limits, partial configurations, and model evidence.

For a 12 V adapter, select `custom` and confirm `12 V`; no extra profile name is needed. A disabled save button explains calibration-path, file-access, compatibility or stale-sample issues. Unknown configurations do not reuse coefficients or assume 19 V. Invalid calibration pauses the affected power estimates and energy accumulation while valid raw telemetry, including charge percentage and voltages, continues to display and record.

## Configuration and data

- The default port is `9086`. To change the port or image version, edit `docker-compose.yaml`, then run `docker compose up -d`.
- Compose automatically reads `docker-compose.yaml`; the top-level `name` field is optional. By default, the project name comes from the deployment directory, so the steps above use `ugreen-ups-panel`.
- History lives in `./data/history.sqlite`, and web calibration settings live in `./data/calibration.json`. Both survive container recreation. Keep and back up the whole `data` directory.
- History retains 10-second aggregates for 7 days, minute aggregates for 90 days, and daily aggregates for 365 days. Upgrading builds daily aggregates from the older records still present in the database; previously expired and deleted records cannot be recovered.
- The container reads host snapshots through a read-only mount. The collector runs alongside the existing UPS service.

See [architecture](docs/architecture.md) for data flow, history storage, and backup details.

<a id="non-root"></a>

## Container user and data-directory permissions

The default Compose file sets `user: "0:0"` under `panel`, running the dashboard as root inside the container to accommodate bind-mounted `data` directories and existing SQLite files on some NAS systems. Unwritable directories or files can cause SQLite “unable to open database” or read-only errors; the dashboard itself does not require root, and this default addresses write access to the actual data directory.

The image itself still defaults to `10001:10001`; Compose's [`user`](https://docs.docker.com/reference/compose-file/services/#user) overrides only the dashboard container's process user. Collector snapshots remain mounted read-only. The dashboard needs no `privileged` mode, USB device mapping, or `docker.sock` mount. Root has greater ability to modify writable mounted files, so a bad mount configuration can affect host files and other services. It is not an absolute safety guarantee; keep mounts narrowly scoped. See [Docker's bind-mount considerations](https://docs.docker.com/engine/storage/bind-mounts/#considerations-and-constraints) and [security notes](SECURITY.md).

All Compose commands in this section must use the original deployment's project name. If the UGOS GUI or `-p` set a name different from the directory name, consistently use `sudo docker compose -p original-project-name ...`, including for `config`, `stop`, and `up`, so these operations target the original dashboard.

To adopt this default in an existing deployment, add `user: "0:0"` under `panel` in the Compose file actually used by that deployment, then run `sudo docker compose up -d --force-recreate panel` from that project directory. Pulling an image or restarting the old container alone does not change its user.

Running as non-root is an alternative. **Identify the actual current data directory and back up the existing data first**; do not replace the database with a new empty directory. From the existing project directory, run:

```sh
cd /volume1/docker/ugreen-ups-panel
sudo docker compose config
```

Replace the example path with your deployment path and inspect the `source` for `target: /data`. Compose resolves `./data` relative to the Compose file's directory; it must refer to the same actual directory as `ups_panel_data_dir` below. Adjust that variable if you use a custom mount. Then change `panel`'s `user` in your existing Compose file to `"10001:10001"`, or remove the override to use the image's default user.

Next, stop the dashboard, adjust only this directory and the four named files, and recreate the dashboard. Before stopping the dashboard or changing permissions, the commands check that the directory is not a symbolic link and each existing named file is a regular file without a symbolic link. If a check fails, verify the actual target and file type first. Missing files are skipped, and the database, WAL, and calibration configuration are preserved.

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

The directory gets mode `0750`; existing `history.sqlite`, `history.sqlite-wal`, `history.sqlite-shm`, and `calibration.json` get `0640`. All are owned by `10001:10001`. Do not use `chmod 777` or recursively change ownership or permissions across a NAS shared folder. If NAS ACLs impose additional restrictions, ensure this UID/GID can access the actual data directory; these mode changes do not replace ACL configuration.

## If there is no data

Open **设备管理 → 运行诊断** to distinguish private-report, system-query, and history-write issues. On the NAS host, run the installed collector's read-only diagnosis:

```sh
cd /opt/ugreen-ups-panel/current
sudo python3 -m ups_panel.doctor
```

For a custom installation path, use the collector's actual source directory. See [diagnostics](docs/diagnostics.md) for optional passive observation and allowlisted downloads. For further investigation, check logs using your original deployment path and Compose project name. Logs may contain identifiers; review them before sharing:

```sh
journalctl -u ugreen-ups-collector.service -n 50 --no-pager
docker compose -f /volume1/docker/ugreen-ups-panel/docker-compose.yaml logs --tail 50
```

NUT displaying a charge percentage does not prove that the driver reads the complete reports this dashboard needs. See [validation scope](docs/validation.md) for requirements and known limitations.

## More documentation

- [Architecture and data flow](docs/architecture.md) · [Protocol fields](docs/fields.md) · [Power calibration](docs/calibration.md)
- [Diagnostics and raw observations](docs/diagnostics.md) · [Hardware reference](docs/hardware.md) · [Validation scope](docs/validation.md) · [Changelog](CHANGELOG.md)
- [Development and contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## References and acknowledgments

Thanks to [cktk/ugreen-ups](https://github.com/cktk/ugreen-ups) for sharing its US3000 USB HID protocol research and telemetry field documentation, which provided the starting point for this project's protocol investigation. Field decoding was then checked against captures from a DXP4800 Plus and US3000.

The host capture interface follows the [Linux usbmon documentation](https://docs.kernel.org/usb/usbmon.html).

## License

Original source code uses the [MIT License](LICENSE). Third-party dependencies retain their own terms; see [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Product names, trademarks, and third-party media belong to their respective owners.
