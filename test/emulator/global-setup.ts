import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import https from "node:https";
import { arch, platform } from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";

export interface EmulatorConnection {
  readonly endpoint: string;
  readonly caFile: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    emulator: EmulatorConnection;
  }
}

const ROOT = path.resolve(import.meta.dirname, "../..");
const PORT = 9297;

function docker(args: string[]): string {
  return execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function emulatorVersion(): string {
  const text = readFileSync(path.join(import.meta.dirname, "versions.env"), "utf8");
  const match = /^AWS_EMULATOR_VERSION=(\S+)$/m.exec(text);
  if (!match?.[1]) throw new Error("versions.env に AWS_EMULATOR_VERSION がない");
  return match[1];
}

// イメージが無ければ、固定したバージョンの rpm からビルドする。ビルドしたあと、バージョンが同じかを確かめる
function ensureImage(version: string): string {
  const image = `aws-emulator:${version}`;
  try {
    docker(["image", "inspect", image]);
  } catch {
    const rpmArch = arch() === "arm64" ? "aarch64" : "x86_64";
    const url = `https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/aws-emulator-${version}-1-${rpmArch}.rpm`;
    docker([
      "build",
      "--quiet",
      "--tag",
      image,
      "--build-arg",
      `RPM_URL=${url}`,
      path.join(import.meta.dirname, "image"),
    ]);
  }
  const actual = execFileSync("docker", ["run", "--rm", image, "-v"], { encoding: "utf8" });
  if (!actual.includes(version)) {
    throw new Error(`AWS Emulator のバージョンが違う(versions.env: ${version}、実際: ${actual})`);
  }
  return image;
}

function healthy(endpoint: string, ca: Buffer): Promise<boolean> {
  return new Promise((resolve) => {
    const request = https.get(`${endpoint}/__admin/health`, { ca }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on("error", () => {
      // 起動の途中は、接続できない
      resolve(false);
    });
  });
}

async function waitHealthy(endpoint: string, caFile: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      if (await healthy(endpoint, readFileSync(caFile))) return;
    } catch {
      // ca.pem は起動のたびに作られる。まだ無いときは待つ
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("AWS Emulator が起動しない");
}

export default async function setup(project: TestProject): Promise<() => void> {
  const image = ensureImage(emulatorVersion());
  // コンテナと共有するフォルダーは、リポジトリの中に作る(Colima はホームの下だけを共有するため)
  const outDir = path.join(ROOT, "out");
  mkdirSync(outDir, { recursive: true });
  const home = mkdtempSync(path.join(outDir, "emulator-"));
  const name = `code-security-modernization-iac-emulator-${String(process.pid)}`;
  const user =
    platform() === "linux"
      ? ["--user", `${String(process.getuid?.())}:${String(process.getgid?.())}`]
      : [];

  docker([
    "run",
    "--detach",
    "--rm",
    "--name",
    name,
    ...user,
    "--memory=2g",
    "--memory-swap=2g",
    "--publish",
    `127.0.0.1::${String(PORT)}`,
    "--env",
    `HOME=${home}`,
    "--volume",
    `${home}:${home}`,
    image,
    "--port",
    String(PORT),
    "--telemetry",
    "off",
    "--auth",
    "off",
  ]);
  const cleanup = (): void => {
    try {
      docker(["rm", "--force", name]);
    } catch {
      // 既に止まっているときは、何もしない
    }
    rmSync(home, { recursive: true, force: true });
  };

  try {
    const mapped = docker(["port", name, `${String(PORT)}/tcp`]).split("\n")[0] ?? "";
    const hostPort = /:(\d+)$/.exec(mapped)?.[1];
    if (!hostPort) throw new Error(`AWS Emulator のポートを取れない(${mapped})`);
    const endpoint = `https://127.0.0.1:${hostPort}`;
    const caFile = path.join(home, ".aws", "emulator", String(PORT), "ca.pem");
    await waitHealthy(endpoint, caFile);
    project.provide("emulator", { endpoint, caFile });
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}
