# <img src="frontend/src/assets/us3000-logo.png" width="32" height="32" alt=""> UGREEN US3000 Power Monitor

[简体中文](README.md) · **English**

[Install](#prerequisites) · [Update](#update) · [Calibration](#web-power-calibration)

A community dashboard for the UGREEN US3000 UPS. A read-only collector runs on your Linux NAS and Docker hosts the dashboard. Your NAS retains control of power-loss protection and shutdown.

The interface and most guides are in Simplified Chinese.

![Power overview showing the adapter powering the NAS through the US3000, 95% charge, a 4 mV cell spread, and today's estimated electricity use and cost](docs/assets/dashboard-demo.png)

<details>
<summary>Energy use over the last 12 months</summary>

![Monthly grid electricity use and costs, with hatched bars for March, August and December](docs/assets/energy-demo.png)

</details>

<details>
<summary>Cell voltages and relative capacity</summary>

![Four cell voltages, a 4 mV spread and a relative capacity comparison with estimated energy, average load and coverage for each discharge](docs/assets/battery-demo.png)

</details>

<details>
<summary>Hardware profile · Dimensions and ports</summary>

![US3000 dimensions, four-cell layout and side panel ports, with power paths, compatible NAS models and key components](docs/assets/hardware-demo.png)

</details>

## Features

- **Live readings** — Power source, charge level, input and output voltages, and cell voltage spread
- **Energy use** — Daily calendar, period comparisons and estimated costs
- **Battery sessions** — Duration, estimated discharge energy and relative capacity
- **History** — Up to a year of trends, an event timeline and CSV export
- **Device management** — Power calibration, diagnostics and collector updates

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

For v0.15.0, we recommend updating both the dashboard and the collector. [Back up the database and calibration settings](docs/architecture.md#备份与维护) first.

If you enabled [web updates](docs/collector-update.md), use your management key under **设备管理 → 版本与更新** to update the collector. Update the dashboard image through Docker and the [host updater](docs/collector-update.md#更新宿主更新服务) separately.

To update both the collector and dashboard from the NAS terminal, adjust the paths below. If you set a custom Compose project name, add `-p original-project-name` to each Compose command.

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

Check the running versions, calibration status and new history entries. Rolling back the collector requires [compatible calibration settings](docs/calibration.md#升级与回滚).

## Web power calibration

Power estimation is off by default. Have a smart plug or power meter ready and open **设备管理 → 功率校准**.

1. Confirm the adapter input voltage (12, 19 or 20 V). Choose `custom` for 12 V.
2. With a steady load on external power and the battery idle, sample for 30 seconds. Enter the AC reading in watts for the same period.
3. Save and wait for the collector to confirm. You can add charging compensation the next time the battery recharges. Leave uncalibrated coefficients blank.

## Configuration and data

- Edit `docker-compose.yaml` to change the port or image version, then run `docker compose up -d`.
- History and calibration settings live in `./data/history.sqlite` and `./data/calibration.json`. Back up the entire `data` directory.
- [History](docs/STORAGE.md) keeps 10-second, minute and daily summaries for 7, 90 and 365 days respectively.

<a id="non-root"></a>

## Container user and data-directory permissions

Compose runs the dashboard as root inside the container so it can write to SQLite on NAS storage. Mount only the required directories and keep collector snapshots read-only. The dashboard needs no privileged mode, USB mapping or `docker.sock`.

<details>
<summary>Change the container user and adjust existing data permissions</summary>

Use your original project directory. If you set a custom project name in UGOS or on the command line, add `-p original-project-name` to every Compose command.

To switch to root, set `user: "0:0"` under `panel` and run `sudo docker compose up -d --force-recreate panel`.

To use the image default of `10001:10001`, back up your data and check the current mount first.

```sh
cd /volume1/docker/ugreen-ups-panel
sudo docker compose config
```

Find the `source` for `target: /data`. Set `ups_panel_data_dir` below to that exact path and adjust the `cd` path. Set `panel.user` to `"10001:10001"` or remove the override.

The commands briefly stop the dashboard, change permissions on the directory and named files only, then recreate the dashboard. If a check fails, verify the paths, file types and symbolic links before proceeding.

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

Check that any NAS ACLs allow this user to read and write the data directory. Avoid `chmod 777` and recursive permission changes on shared folders.

</details>

## If there is no data

Open **设备管理 → 运行诊断** to check USB reports, NUT queries and history writes. Even if NUT shows the charge level, verify that the driver continuously reads full `0x71` reports.

Run the read-only check from the collector installation directory on the NAS.

```sh
cd /opt/ugreen-ups-panel/current
sudo python3 -m ups_panel.doctor
```

Adjust the deployment path and project name before checking logs. Remove device identifiers before sharing them.

```sh
journalctl -u ugreen-ups-collector.service -n 50 --no-pager
docker compose -f /volume1/docker/ugreen-ups-panel/docker-compose.yaml logs --tail 50
```

## More documentation

- [Energy use](docs/energy-usage.md) · [Cell balance and discharge](docs/battery-observation.md) · [Relative capacity](docs/battery-capacity.md) · [Collector updates](docs/collector-update.md)
- [Architecture and data flow](docs/architecture.md) · [Protocol fields](docs/fields.md) · [Power calibration](docs/calibration.md)
- [Diagnostics and raw observations](docs/diagnostics.md) · [Hardware reference](docs/hardware.md) · [Validation scope](docs/validation.md) · [Changelog](CHANGELOG.md)
- [Development and contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## References and acknowledgments

Thanks to [cktk/ugreen-ups](https://github.com/cktk/ugreen-ups) for the US3000 USB HID protocol research.

The host capture interface follows the [Linux usbmon documentation](https://docs.kernel.org/usb/usbmon.html).

## License

Original source code uses the [MIT License](LICENSE). Third-party dependencies retain their own terms; see [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Product names, trademarks, and third-party media belong to their respective owners.
