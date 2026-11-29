// In-memory stand-in for the Rust backend, loaded only in `vite --mode e2e`.
// The scenario comes from the URL, e.g. `/?scenario=nodevice`.
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

type Args = Record<string, unknown>;

const scenario = new URLSearchParams(location.search).get("scenario") ?? "default";

const device = {
  serial: "R58M123",
  state: scenario === "unauthorized" ? "unauthorized" : "device",
  kind: "usb",
  model: "Pixel 7",
  product: "panther",
  phone: "R58M123",
};

const wireless = {
  ...device,
  serial: "192.168.1.20:40001",
  kind: "wifi",
};

/** A phone that appears once its QR code is "scanned". */
const scanned = {
  ...wireless,
  serial: "192.168.1.30:40002",
  model: "Pixel 9",
  phone: "NEW456",
};

let paired = false;

const debugSettings = {
  sdk: 34,
  wireless: true,
  authExpires: true,
  stayAwake: false,
  verifyInstalls: true,
  usbMode: "mtp",
  tcpPort: null,
  computers: ["user@pc"],
  canRevoke: true,
};

const apps = [
  {
    package: "com.spotify.music",
    label: "Spotify",
    system: false,
    disabled: false,
    installed: true,
  },
  { package: "org.mozilla.firefox", label: "", system: false, disabled: false, installed: true },
  { package: "com.facebook.services", label: "", system: true, disabled: false, installed: true },
  { package: "com.android.systemui", label: "", system: true, disabled: false, installed: true },
  {
    package: "com.old.removed",
    label: "Old Removed",
    system: true,
    disabled: false,
    installed: false,
  },
  {
    package: "com.old.disabled",
    label: "Old Disabled",
    system: true,
    disabled: true,
    installed: true,
  },
];

const debloatInfo: Record<string, unknown> = {
  "com.facebook.services": {
    list: "Misc",
    description: "Facebook services preinstalled by the OEM.",
    removal: "Recommended",
    dependencies: [],
    neededBy: [],
  },
  "com.android.systemui": {
    list: "Aosp",
    description: "System UI. Removing it bootloops the device.",
    removal: "Unsafe",
    dependencies: [],
    neededBy: [],
  },
};

const state = {
  settings: {
    language: null as string | null,
    backupDir: null,
    notifications: false,
    sound: false,
    confirmDestructive: true,
    fileLogging: true,
    verifyHashOnRestore: false,
    closeToTray: true,
    autoConnect: true,
  },
  backups: [] as Args[],
  calls: [] as { cmd: string; args: Args }[],
};

(window as unknown as { __calls: typeof state.calls }).__calls = state.calls;

const ask = {
  phone: "ABC123",
  model: "Pixel 7",
  batch: "b1",
  kind: "app",
  names: ["com.spotify.music"],
  count: 2,
  data: true,
  obb: false,
  externalData: false,
  media: false,
  label: "",
  seconds: 120,
};

/** What the backend tells about a phone's group of two apps, the second with a warning. */
async function phoneBackup() {
  const pause = () => new Promise((done) => setTimeout(done, 400));
  const job = {
    phone: ask.phone,
    model: ask.model,
    batch: ask.batch,
    size: 2,
    kind: "app",
    error: null,
    reason: null,
  };
  for (const [index, name] of ["com.spotify.music", "org.mozilla.firefox"].entries()) {
    const item = { ...job, index, id: `r${index}`, names: [name], label: "", parts: ["apk"] };
    await emit("phone-job-event", { ...item, state: "running", notes: [] });
    await emit("task-progress", {
      taskId: `phone-r${index}`,
      state: "running",
      stage: "apk",
      item: name,
      current: 5,
      total: 10,
    });
    await pause();
    const notes = index === 1 ? ["data_skipped"] : [];
    await emit("phone-job-event", { ...item, state: "done", notes });
  }
  await emit("phone-batch-end", { ...job, reason: "finished", detail: "" });
}

const handlers: Record<string, (args: Args) => unknown> = {
  list_devices: () => {
    if (scenario === "nodevice") return [];
    if (scenario === "wireless") return [wireless];
    return paired ? [device, scanned] : [device];
  },
  wireless_discover: () => ({
    phones:
      scenario === "wireless"
        ? [
            {
              key: "R58M123",
              name: "adb-R58M123-abc",
              model: "Pixel 7",
              addresses: [wireless.serial],
              connected: [wireless.serial],
              online: true,
              saved: true,
            },
          ]
        : [],
    codePairing: null,
  }),
  wireless_new_qr: () => ({ name: "easyadb-test", password: "secret", qrText: "WIFI:T:ADB;;" }),
  wireless_find_pairing: () => (scenario === "scan" ? "192.168.1.30:37000" : null),
  wireless_pair: () => {
    paired = true;
    return true;
  },
  get_debug_settings: () => debugSettings,
  set_debug_setting: (a) => {
    const setting = a.setting as { kind: string; value: boolean };
    if (setting.kind === "stay_awake") debugSettings.stayAwake = setting.value;
    return null;
  },
  revoke_authorizations: () => null,
  get_adb_info: () => ({ version: "37.0.3", path: "C:\\adb.exe", mdns: true }),
  check_device_root: () => scenario !== "noroot",
  restart_system_ui: () => null,
  skip_task_item: () => true,
  load_app_icons: () => [],
  list_phone_backups: () =>
    scenario === "phonebackups"
      ? [
          {
            id: "com.old.app_20260101-100000",
            package: "com.old.app",
            label: "Old App",
            versionName: "1.0",
            createdAt: "2026-01-01T10:00:00+03:00",
            totalBytes: 5242880,
            needsRoot: true,
            onPc: false,
          },
        ]
      : [],
  list_phone_system: () => (scenario === "phonebackups" ? ["system_20260101-100000.json"] : []),
  pull_phone_backups: (a) =>
    [...(a.ids as string[]), ...(a.system as string[])].map((id) => ({ id, error: null })),
  list_system_backups: () =>
    scenario === "systembackup"
      ? [
          {
            id: "system_20260101-100000.json",
            createdAt: "2026-01-01T10:00:00+03:00",
            deviceModel: "POCO F4",
            settingsCount: 4,
            rolesCount: 1,
            wifiCount: 2,
          },
        ]
      : [],
  restore_system_backup: () => ({
    applied: 3,
    failed: [{ item: "global/private_dns_mode", error: { code: "adb_failed", detail: "x" } }],
  }),
  open_web_search: () => null,
  get_settings: () => state.settings,
  save_settings: (a) => {
    state.settings = a.settings as typeof state.settings;
    return null;
  },
  get_backup_root: () => "C:\\Users\\Test\\Documents\\EasyADB\\Backups",
  get_device_details: () => ({
    serial: device.serial,
    model: "Pixel 7",
    marketName: "",
    manufacturer: "Google",
    androidVersion: "14",
    sdk: 34,
    build: "UQ1A.240205.002",
    abi: "arm64-v8a",
    hasSu: true,
    easyAndroid: scenario === "phonebackups",
    bootloaderLocked: false,
    verifiedBoot: "orange",
    selinux: "Enforcing",
  }),
  list_device_apps: () => apps,
  phone_counts: () => ({ messages: 100, calls: 74 }),
  get_app_sizes: (a) =>
    (a.packages as string[]).map((p) => ({ package: p, apkBytes: 25_000_000, obbBytes: 0 })),
  list_backups: () => state.backups,
  start_backup: async (a) => {
    const packages = a.packages as string[];
    await emit("task-progress", {
      taskId: a.taskId,
      state: "running",
      stage: "apk",
      item: packages[0],
      current: 1,
      total: 2,
    });
    for (const pkg of packages) {
      state.backups.unshift({
        id: `${pkg}_20260101-120000`,
        path: `C:\\Backups\\${pkg}_20260101-120000`,
        package: pkg,
        label: apps.find((x) => x.package === pkg)?.label ?? null,
        versionName: "1.0",
        createdAt: "2026-01-01T12:00:00+03:00",
        totalBytes: 25_000_000,
        hasObb: false,
        hasData: false,
        hasExternal: false,
        hasMedia: false,
        permissionCount: 3,
        deviceModel: "Pixel 7",
      });
    }
    const noRoot = scenario === "noroot" && (a.options as { includeData: boolean }).includeData;
    return packages.map((pkg) => ({
      package: pkg,
      id: `${pkg}_20260101-120000`,
      error: null,
      dataSkipped: noRoot,
    }));
  },
  start_restore: (a) => ({
    data:
      scenario === "noroot" && (a.options as { restoreData: boolean }).restoreData
        ? "no_root"
        : "not_requested",
    detail: null,
    permissionsGranted: 0,
    permissionsTotal: 0,
    specialFailed: 0,
  }),
  list_files: () => [
    {
      name: "Download",
      path: "/sdcard/Download",
      isDir: true,
      isLink: false,
      size: 0,
      modified: 1700000000,
    },
    {
      name: "notes.txt",
      path: "/sdcard/notes.txt",
      isDir: false,
      isLink: false,
      size: 1024,
      modified: 1700000000,
    },
  ],
  local_places: () => [
    { kind: "downloads", path: "C:\\Users\\Test\\Downloads" },
    { kind: "drive", path: "D:\\" },
  ],
  list_local: (a) => {
    const entry = (name: string, isDir: boolean, isHidden = false) => ({
      name,
      path: `${a.path as string}\\${name}`,
      isDir,
      isHidden,
      size: isDir ? 0 : 2048,
      modified: 1700000000,
    });
    return String(a.path).endsWith("album")
      ? [entry("movie.zip", false)]
      : [entry("album", true), entry("movie.zip", false), entry("desktop.ini", false, true)];
  },
  local_size: () => 4096,
  get_path_sizes: (a) => (a.paths as string[]).map(() => 1024),
  push_paths: (a) => ({
    done: (a.paths as string[]).length,
    total: (a.paths as string[]).length,
    bytes: 2048,
    partial: null,
    error: null,
  }),
  pull_paths: (a) => ({
    done: (a.paths as string[]).length,
    total: (a.paths as string[]).length,
    bytes: 1024,
    partial: null,
    error: null,
  }),
  list_debloat_apps: () =>
    apps.map((app) => ({
      app,
      info: debloatInfo[app.package] ?? null,
      protected: app.package === "com.android.systemui",
    })),
  apply_debloat: (a) =>
    (a.entries as { package: string }[]).map((e) => ({ package: e.package, error: null })),
  phone_activity: () => ({ asks: scenario === "phonerequest" ? [ask] : [], jobs: [] }),
  answer_phone_request: () => {
    void phoneBackup();
    return true;
  },
  start_speed_test: () => ({ toPc: 10.5, toPhone: 21 }),
  "plugin:app|version": () => "0.2.0",
  "plugin:notification|is_permission_granted": () => false,
  "plugin:notification|request_permission": () => "denied",
};

export function install() {
  mockWindows("main");
  mockIPC(
    (cmd, payload) => {
      const args = (payload ?? {}) as Args;
      state.calls.push({ cmd, args });
      const handler = handlers[cmd];
      return handler ? handler(args) : null;
    },
    { shouldMockEvents: true },
  );
}
