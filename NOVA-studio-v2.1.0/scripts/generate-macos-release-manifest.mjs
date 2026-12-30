import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function command(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${binary} failed: ${result.stderr || result.stdout}`);
  }
  return `${result.stdout || ""}${result.stderr || ""}`.trim();
}

function classifySignature(signature, authorities) {
  if (/Signature=adhoc/i.test(signature)) return "ad-hoc";
  if (authorities.some((authority) => /^Developer ID Application:/.test(authority))) {
    return "Developer ID";
  }
  if (authorities.some((authority) => /^Apple Development:/.test(authority))) {
    return "Apple Development";
  }
  if (authorities.some((authority) => /^Apple Distribution:/.test(authority))) {
    return "Apple Distribution";
  }
  return authorities.length ? "other-signed" : "unknown";
}

export async function createMacosReleaseManifest({ bundleDir, commit, runnerArch, run = command }) {
  if (!commit || !/^[0-9a-f]{40}$/i.test(commit)) {
    throw new Error("GITHUB_SHA must be a full 40-character commit SHA.");
  }
  if (runnerArch !== "arm64" && runnerArch !== "x64") {
    throw new Error(`Expected an arm64 or x64 macOS runner, received: ${runnerArch || "unknown"}`);
  }
  const bundleStat = lstatSync(bundleDir);
  if (!bundleStat.isDirectory() || bundleStat.isSymbolicLink()) {
    throw new Error("The release bundle root must be a real directory, not a symlink.");
  }
  const files = walk(bundleDir);
  const appPaths = files.filter((path) => path.endsWith(".app/Contents/Info.plist"));
  const dmgPaths = files.filter((path) => path.endsWith(".dmg"));
  if (appPaths.length !== 1 || dmgPaths.length !== 1) {
    throw new Error(
      `Expected exactly one .app bundle and one .dmg installer; found ${appPaths.length} app bundle(s) and ${dmgPaths.length} installer(s).`,
    );
  }
  const [appPath] = appPaths;
  const [dmgPath] = dmgPaths;

  const bundleRoot = realpathSync(bundleDir);
  const app = appPath.slice(0, -"/Contents/Info.plist".length);
  const plist = appPath;
  const appStat = lstatSync(app);
  const contentsPath = join(app, "Contents");
  const macosPath = join(contentsPath, "MacOS");
  const contentsStat = lstatSync(contentsPath);
  const macosStat = lstatSync(macosPath);
  const plistStat = lstatSync(plist);
  const dmgStat = lstatSync(dmgPath);
  const isWithin = (parent, candidate) => {
    const path = relative(parent, candidate);
    return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
  };
  if (!appStat.isDirectory() || appStat.isSymbolicLink() || !isWithin(bundleRoot, realpathSync(app))) {
    throw new Error("The app bundle must be a real directory contained in the release bundle.");
  }
  if (!contentsStat.isDirectory() || contentsStat.isSymbolicLink() || !isWithin(realpathSync(app), realpathSync(contentsPath))) {
    throw new Error("The app Contents directory must be a real directory contained inside the app bundle.");
  }
  if (!macosStat.isDirectory() || macosStat.isSymbolicLink() || !isWithin(realpathSync(app), realpathSync(macosPath))) {
    throw new Error("The app MacOS executable directory must be a real directory contained inside the app bundle.");
  }
  if (!plistStat.isFile() || plistStat.isSymbolicLink() || !isWithin(realpathSync(app), realpathSync(plist))) {
    throw new Error("The app Info.plist must be a regular file contained inside the app bundle.");
  }
  if (!dmgStat.isFile() || !isWithin(bundleRoot, realpathSync(dmgPath))) {
    throw new Error("The macOS installer must be a regular file contained inside the release bundle.");
  }
  const executableName = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleExecutable", plist]);
  if (!/^[A-Za-z0-9._-]+$/.test(executableName) || executableName.includes("/") || executableName === "." || executableName === "..") {
    throw new Error("The app bundle contains an invalid CFBundleExecutable name.");
  }
  const executable = join(app, "Contents", "MacOS", executableName);
  if (!existsSync(executable) || !lstatSync(executable).isFile()) {
    throw new Error(`The app executable is missing or is not a regular, non-symlink file: ${executable}`);
  }
  if ((lstatSync(executable).mode & 0o111) === 0) {
    throw new Error(`The app executable does not have an executable permission bit: ${executable}`);
  }
  if (!isWithin(realpathSync(app), realpathSync(executable))) {
    throw new Error("The app executable resolves outside the app bundle.");
  }
  const signature = run("codesign", ["-dv", "--verbose=4", app]);
  const authorities = [...signature.matchAll(/^Authority=(.+)$/gm)].map((match) => match[1]);
  const signatureType = classifySignature(signature, authorities);
  const bundleIdentifier = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist]);
  const version = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", plist]);
  const build = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleVersion", plist]);
  if (!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(bundleIdentifier) || !/^[0-9]+(?:\.[0-9]+){0,2}$/.test(version) || !/^[0-9]+(?:\.[0-9]+){0,2}$/.test(build)) {
    throw new Error("The app bundle identifier, version, or build metadata is missing or invalid.");
  }
  const signatureIdentifier = signature.match(/^Identifier=(.+)$/m)?.[1];
  const codeDirectoryHash = signature.match(/^CDHash=(.+)$/m)?.[1];
  if (!signatureIdentifier || signatureIdentifier !== bundleIdentifier || !codeDirectoryHash || !/^[a-f0-9]+$/i.test(codeDirectoryHash)) {
    throw new Error("The app code signature identifier or CodeDirectory hash is missing or does not match CFBundleIdentifier.");
  }
  const manifest = {
    schemaVersion: 1,
    product: "NOVA",
    commit,
    target: "aarch64-apple-darwin",
    runnerArchitecture: runnerArch,
    createdAt: new Date().toISOString(),
    application: {
      file: basename(app),
      bundleIdentifier,
      codeSignatureIdentifier: signatureIdentifier,
      codeDirectoryHash,
      version,
      build,
      executable: basename(executable),
      executableSha256: await sha256(executable),
      signature: signatureType,
      signingAuthorities: authorities,
    },
    installer: {
      file: basename(dmgPath),
      sizeBytes: statSync(dmgPath).size,
      sha256: await sha256(dmgPath),
    },
  };
  return manifest;
}

async function main() {
  const bundleDir = process.argv[2] ?? "src-tauri/target/aarch64-apple-darwin/release/bundle";
  const manifest = await createMacosReleaseManifest({
    bundleDir,
    commit: process.env.GITHUB_SHA,
    runnerArch: process.arch === "arm64" ? "arm64" : process.arch,
  });
  const manifestPath = join(bundleDir, "NOVA-macos-release-manifest.json");
  const checksumPath = join(bundleDir, "SHA256SUMS.txt");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
  writeFileSync(
    checksumPath,
    `${manifest.installer.sha256}  ${manifest.installer.file}\n${manifest.application.executableSha256}  ${manifest.application.file}/Contents/MacOS/${manifest.application.executable}\n`,
    { mode: 0o644 },
  );
  console.log(`Wrote ${manifestPath} and ${checksumPath}`);
  console.log(`Commit: ${manifest.commit}; signing: ${manifest.application.signature}`);
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (direct) {
  try {
    await main();
  } catch (error) {
    console.error(`macos-manifest: ${error.message}`);
    process.exitCode = 1;
  }
}
