import { spawn } from "node:child_process";

const [command, ...args] = process.argv.slice(2);

if (!command) {
  console.error("Usage: node scripts/clean-env.mjs <command> [args ...]");
  process.exit(2);
}

for (const name of [
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
]) {
  delete process.env[name];
}

process.env.NO_PROXY = "127.0.0.1,localhost";
process.env.no_proxy = "127.0.0.1,localhost";

if (process.platform === "linux") {
  process.env.GIO_USE_PROXY_RESOLVER = "gnome";
  process.env.GSETTINGS_BACKEND = "memory";
}

const spawnCommand = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : command;
const spawnArgs = process.platform === "win32"
  ? ["/d", "/s", "/c", command, ...args]
  : args;

const child = spawn(spawnCommand, spawnArgs, {
  env: process.env,
  shell: false,
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 1);
  }
});
