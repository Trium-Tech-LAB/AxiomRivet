# Security profiles of the application container

Each check of the rule engine and of Lean, and each rendering and OCR of a drawing zone, runs in
bubblewrap inside the application container (`src/lib/checks/sandbox.server.ts`): new user, mount,
network, PID, IPC, UTS and cgroup namespaces, no further user namespace inside, a new root
holding only the system's programs and libraries and the files that run needs, read-only (the
sandbox's root and `/dev` included; a private `/tmp` of 16 MiB), no network, `prlimit` limits.
The parsing of a PDF's text and annotations stays in the application's process. The one-shot
`measure` container runs none of them and keeps Docker's default profiles. Docker's defaults forbid
a process without capabilities to create those namespaces, so the container gets exactly three
relaxations, set in `deploy/compose.yml` and checked by `sudo axr selftest`:

| Relaxation | Why | What still holds |
|---|---|---|
| `seccomp=seccomp-app.json` | Docker's default profile refuses `unshare`, `clone` with namespace flags, `mount`, `umount2`, `pivot_root` and `sethostname` to a process without `CAP_SYS_ADMIN` | Every other rule of Docker's default profile. The container has no capability at all (`cap_drop: [ALL]`), so a mount or a host name succeeds only inside a namespace bubblewrap created, never on the host or for the container itself |
| `systempaths=unconfined` | Docker masks parts of `/proc`, and the kernel then refuses the fresh `/proc` that bubblewrap mounts for each check | The container runs as a non-root account, so it still cannot write `core_pattern`, `sysrq-trigger` or any file of `/proc/sys`, nor read `kcore` (tested). **Never run this container as root**: root could reach the host through `/proc` |
| `apparmor=axiomrivet-app` | Docker's `docker-default` AppArmor profile has `deny mount,`, and Ubuntu restricts unprivileged user namespaces (`kernel.apparmor_restrict_unprivileged_userns=1`) to profiles that allow them | Every rule of `docker-default`; only `userns,`, `mount,` and `pivot_root,` are added, and the writes to `/proc/sys/user/` (since 1.15.3: bubblewrap's `--disable-userns` lowers its own user namespace's limit there; the kernel refuses them without `CAP_SYS_RESOURCE` in the owning namespace). Ignored by Docker where AppArmor is off |

Never: `privileged`, an added capability, `seccomp=unconfined`, root, or the Docker socket in this
container.

Tested on 2026-12-04 on Ubuntu 26.04.1 LTS (kernel 7.0, AppArmor, Docker 29.1.3 from Ubuntu) with
the bubblewrap command of the sandbox, as uid 10001, no capability, read-only root:

| Options | Result |
|---|---|
| Docker's defaults | refused: "No permissions to create a new namespace" |
| `seccomp-app.json` | refused by AppArmor: "Failed to make / slave: Permission denied" |
| `seccomp-app.json` and `systempaths=unconfined` | refused by AppArmor, as above |
| the three relaxations above | runs; inside, `/usr` read-only, `core_pattern` and `kcore` refused |
| `seccomp-app.json` and the AppArmor profile, without `systempaths=unconfined` | refused: "Can't mount proc on /proc: Operation not permitted" |

## Where they come from

- `seccomp-app.json`: Docker's default profile, `seccomp/default.json` of
  [moby/profiles](https://github.com/moby/profiles) (Apache-2.0) as fetched on 2026-12-04
  (SHA-256 of the fetched file `3320527d4568265ac97a077609b1bfd4cfd0d789eeb9239b7e094b1526675406`),
  reformatted, with one rule added at the end: `clone`, `mount`, `pivot_root`, `sethostname`,
  `umount2` and `unshare` allowed (`sethostname` since 1.15.3: bubblewrap names its own UTS
  namespace `sandbox`). The host's Docker is not pinned: when its own default profile changes, this
  copy does not follow; `sudo axr selftest` runs the sandbox tests on every install, and the CI job
  `sandbox-container` runs the sandbox under both files on Ubuntu with AppArmor on.
- `axiomrivet-app.apparmor`: Docker's `docker-default` profile, from the template of
  [moby/moby](https://github.com/moby/moby) `profiles/apparmor/template.go` (Apache-2.0), with
  `deny mount,` replaced by `mount,`, `userns,` and `pivot_root,` added, and the write denials of
  `@{PROC}/sys/[^k]**` and `/sys/[^f]*/**` narrowed to leave out `/proc/sys/user/` and the same
  path named from the mount's root (since 1.15.3); the signal and ptrace
  peers are this profile's own name. `install.sh` installs it as `/etc/apparmor.d/axiomrivet-app`
  and loads it where AppArmor is on.
