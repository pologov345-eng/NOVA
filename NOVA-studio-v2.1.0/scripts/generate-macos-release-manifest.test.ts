import { chmodSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMacosReleaseManifest } from "./generate-macos-release-manifest.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("macOS release manifest", () => {
  it("rejects unsupported runner architectures and abbreviated commit identities", async () => {
    await expect(createMacosReleaseManifest({ bundleDir: "/missing", commit: "abc", runnerArch: "arm64" })).rejects.toThrow(/40-character/);
    await expect(createMacosReleaseManifest({ bundleDir: "/missing", commit: "a".repeat(40), runnerArch: "linux-x64" })).rejects.toThrow(/arm64 or x64 macOS runner/);
  });

  it("rejects a symlinked release bundle root", async () => {
    const target = mkdtempSync(join(tmpdir(), "nova-manifest-root-"));
    roots.push(target);
    const link = `${target}-link`;
    symlinkSync(target, link);
    roots.push(link);
    await expect(createMacosReleaseManifest({
      bundleDir: link, commit: "a".repeat(40), runnerArch: "arm64",
    })).rejects.toThrow(/release bundle root must be a real directory/);
  });

  it("requires both app and installer outputs", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-"));
    roots.push(root);
    await expect(createMacosReleaseManifest({ bundleDir: root, commit: "a".repeat(40), runnerArch: "arm64" })).rejects.toThrow(/exactly one .app bundle and one .dmg installer/);
  });

  it("records artifact hashes, app identity and ad-hoc signing status", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    const contents = join(app, "Contents");
    const macos = join(contents, "MacOS");
    mkdirSync(macos, { recursive: true });
    writeFileSync(join(contents, "Info.plist"), "fixture");
    writeFileSync(join(macos, "NOVA"), "arm64 executable fixture", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "installer fixture");

    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nExecutable=fixture\nSignature=adhoc\n";
      const key = String(args[1]).split(":")[1];
      const values: Record<string, string> = {
        CFBundleExecutable: "NOVA",
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
      };
      return values[key];
    };
    const manifest = await createMacosReleaseManifest({
      bundleDir: root,
      commit: "b".repeat(40),
      runnerArch: "x64",
      run,
    });
    expect(manifest).toMatchObject({
      product: "NOVA",
      runnerArchitecture: "x64",
      commit: "b".repeat(40),
      target: "aarch64-apple-darwin",
      application: {
        bundleIdentifier: "ai.nova.studio",
        codeSignatureIdentifier: "ai.nova.studio",
        codeDirectoryHash: "0123456789abcdef",
        version: "2.1.0",
        build: "210",
        signature: "ad-hoc",
      },
      installer: { file: "NOVA.dmg", sizeBytes: 17 },
    });
    expect(manifest.installer.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(manifest.application.executableSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(manifest.application.codeSignatureIdentifier).toBe("ai.nova.studio");
    expect(manifest.application.codeDirectoryHash).toBe("0123456789abcdef");
  });


  it("rejects a signature identifier that differs from the app bundle identifier", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-signature-id-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(join(app, "Contents", "MacOS", "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "disk image");
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=unexpected.bundle\nCDHash=0123456789abcdef\nSignature=adhoc\n";
      return ({ CFBundleExecutable: "NOVA", CFBundleIdentifier: "ai.nova.studio", CFBundleShortVersionString: "2.1.0", CFBundleVersion: "210" } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    await expect(createMacosReleaseManifest({ bundleDir: root, commit: "a".repeat(40), runnerArch: "arm64", run }))
      .rejects.toThrow(/signature identifier or CodeDirectory hash/);
  });

  it("does not mislabel Apple Development or unrelated certificates as Developer ID", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(join(app, "Contents", "MacOS", "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "disk image");
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nAuthority=Apple Development: NOVA (TEAM123)\n";
      return ({ CFBundleExecutable: "NOVA", CFBundleIdentifier: "ai.nova.studio", CFBundleShortVersionString: "2.1.0", CFBundleVersion: "210" } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    const manifest = await createMacosReleaseManifest({ bundleDir: root, commit: "d".repeat(40), runnerArch: "arm64", run });
    expect(manifest.application.signature).toBe("Apple Development");
  });

  it("labels Developer ID signing and records its certificate authorities", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(join(app, "Contents", "MacOS", "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "disk image");
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nAuthority=Developer ID Application: NOVA\nAuthority=Developer ID Certification Authority\n";
      return ({ CFBundleExecutable: "NOVA", CFBundleIdentifier: "ai.nova.studio", CFBundleShortVersionString: "2.1.0", CFBundleVersion: "210" } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    const manifest = await createMacosReleaseManifest({ bundleDir: root, commit: "c".repeat(40), runnerArch: "arm64", run });
    expect(manifest.application.signature).toBe("Developer ID");
    expect(manifest.application.signingAuthorities).toEqual([
      "Developer ID Application: NOVA",
      "Developer ID Certification Authority",
    ]);
  });
  it("does not label a Developer ID Installer certificate as an app signature", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(join(app, "Contents", "MacOS", "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "disk image");
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nAuthority=Developer ID Installer: NOVA (TEAM123)\n";
      return ({ CFBundleExecutable: "NOVA", CFBundleIdentifier: "ai.nova.studio", CFBundleShortVersionString: "2.1.0", CFBundleVersion: "210" } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    const manifest = await createMacosReleaseManifest({ bundleDir: root, commit: "e".repeat(40), runnerArch: "arm64", run });
    expect(manifest.application.signature).toBe("other-signed");
  });

  it("rejects unsafe and missing executable names before hashing", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(join(root, "NOVA.dmg"), "disk image");
    const run = (executableName: string) => (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nSignature=adhoc\n";
      const values: Record<string, string> = {
        CFBundleExecutable: executableName,
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
      };
      return values[String(args[1]).split(":")[1]];
    };
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "f".repeat(40), runnerArch: "arm64", run: run("../escape"),
    })).rejects.toThrow(/invalid CFBundleExecutable/);
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "f".repeat(40), runnerArch: "arm64", run: run("NOVA"),
    })).rejects.toThrow(/executable is missing/);
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "f".repeat(40), runnerArch: "arm64", run: run("NOVA\\nInjected"),
    })).rejects.toThrow(/invalid CFBundleExecutable/);
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "f".repeat(40), runnerArch: "arm64", run: run("NOVA name"),
    })).rejects.toThrow(/invalid CFBundleExecutable/);
  });


  it("rejects a regular app executable without executable permissions", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-noexec-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    const executable = join(app, "Contents", "MacOS", "NOVA");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(executable, "binary", { mode: 0o644 });
    writeFileSync(join(root, "NOVA.dmg"), "installer");
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\\nCDHash=0123456789abcdef\\nSignature=adhoc\\n";
      return ({
        CFBundleExecutable: "NOVA",
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
      } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    chmodSync(executable, 0o644);
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "a".repeat(40), runnerArch: "arm64", run,
    })).rejects.toThrow(/does not have an executable permission bit/);
  });

  it("rejects symlinked plist, executable and installer inputs", async () => {
    const makeRoot = () => {
      const root = mkdtempSync(join(tmpdir(), "nova-manifest-symlink-"));
      roots.push(root);
      const app = join(root, "NOVA.app");
      const contents = join(app, "Contents");
      const macos = join(contents, "MacOS");
      mkdirSync(macos, { recursive: true });
      writeFileSync(join(contents, "Info.real.plist"), "fixture");
      writeFileSync(join(macos, "NOVA.real"), "binary", { mode: 0o755 });
      writeFileSync(join(root, "NOVA.real.payload"), "installer");
      return { root, contents, macos };
    };
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nSignature=adhoc\n";
      return ({
        CFBundleExecutable: "NOVA",
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
      } as Record<string, string>)[String(args[1]).split(":")[1]];
    };

    const plistFixture = makeRoot();
    symlinkSync("Info.real.plist", join(plistFixture.contents, "Info.plist"));
    symlinkSync(join(plistFixture.root, "NOVA.real.payload"), join(plistFixture.root, "NOVA.dmg"));
    await expect(createMacosReleaseManifest({
      bundleDir: plistFixture.root, commit: "a".repeat(40), runnerArch: "arm64", run,
    })).rejects.toThrow(/Info.plist must be a regular/);

    const executableFixture = makeRoot();
    writeFileSync(join(executableFixture.contents, "Info.plist"), "fixture");
    writeFileSync(join(executableFixture.root, "NOVA.dmg"), "installer");
    symlinkSync(join(executableFixture.root, "NOVA.real.payload"), join(executableFixture.macos, "NOVA"));
    await expect(createMacosReleaseManifest({
      bundleDir: executableFixture.root, commit: "b".repeat(40), runnerArch: "arm64", run,
    })).rejects.toThrow(/executable is missing or is not a regular/);

    const installerFixture = makeRoot();
    writeFileSync(join(installerFixture.contents, "Info.plist"), "fixture");
    symlinkSync(join(installerFixture.root, "NOVA.real.payload"), join(installerFixture.root, "NOVA.dmg"));
    await expect(createMacosReleaseManifest({
      bundleDir: installerFixture.root, commit: "c".repeat(40), runnerArch: "arm64", run,
    })).rejects.toThrow(/installer must be a regular/);
  });


  it("rejects ambiguous release bundles with multiple apps or installers", async () => {
    const makeApp = (root: string, name: string) => {
      const app = join(root, name);
      mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
      writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
      writeFileSync(join(app, "Contents", "MacOS", name.slice(0, -4)), "binary");
    };

    const multipleApps = mkdtempSync(join(tmpdir(), "nova-manifest-multiple-apps-"));
    roots.push(multipleApps);
    makeApp(multipleApps, "NOVA.app");
    makeApp(multipleApps, "NOVA-copy.app");
    writeFileSync(join(multipleApps, "NOVA.dmg"), "installer");
    await expect(createMacosReleaseManifest({
      bundleDir: multipleApps, commit: "e".repeat(40), runnerArch: "arm64",
    })).rejects.toThrow(/exactly one .app bundle and one .dmg installer/);

    const multipleInstallers = mkdtempSync(join(tmpdir(), "nova-manifest-multiple-dmgs-"));
    roots.push(multipleInstallers);
    makeApp(multipleInstallers, "NOVA.app");
    writeFileSync(join(multipleInstallers, "NOVA.dmg"), "installer");
    writeFileSync(join(multipleInstallers, "NOVA-copy.dmg"), "installer copy");
    await expect(createMacosReleaseManifest({
      bundleDir: multipleInstallers, commit: "f".repeat(40), runnerArch: "arm64",
    })).rejects.toThrow(/exactly one .app bundle and one .dmg installer/);
  });

  it("rejects a symlinked MacOS directory even when its target stays inside the app", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-internal-link-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    const contents = join(app, "Contents");
    const realMacos = join(contents, "RealMacOS");
    mkdirSync(realMacos, { recursive: true });
    writeFileSync(join(contents, "Info.plist"), "fixture");
    writeFileSync(join(realMacos, "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "installer");
    symlinkSync(realMacos, join(contents, "MacOS"));
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nSignature=adhoc\n";
      return ({
        CFBundleExecutable: "NOVA",
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
      } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "d".repeat(40), runnerArch: "arm64", run,
    })).rejects.toThrow(/MacOS executable directory must be a real directory/);
  });

  it("rejects app executable directories that resolve outside the app", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-parent-link-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    const contents = join(app, "Contents");
    const externalMacos = join(root, "ExternalMacOS");
    mkdirSync(contents, { recursive: true });
    mkdirSync(externalMacos, { recursive: true });
    writeFileSync(join(contents, "Info.plist"), "fixture");
    writeFileSync(join(externalMacos, "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "installer");
    symlinkSync(externalMacos, join(contents, "MacOS"));
    const run = (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nSignature=adhoc\n";
      return ({
        CFBundleExecutable: "NOVA",
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
      } as Record<string, string>)[String(args[1]).split(":")[1]];
    };
    await expect(createMacosReleaseManifest({
      bundleDir: root, commit: "d".repeat(40), runnerArch: "arm64", run,
    })).rejects.toThrow(/MacOS executable directory must be a real directory/);
  });

  it("rejects invalid bundle identifiers and missing version/build metadata", async () => {
    const root = mkdtempSync(join(tmpdir(), "nova-manifest-metadata-"));
    roots.push(root);
    const app = join(root, "NOVA.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "fixture");
    writeFileSync(join(app, "Contents", "MacOS", "NOVA"), "binary", { mode: 0o755 });
    writeFileSync(join(root, "NOVA.dmg"), "installer");
    const makeRun = (overrides: Record<string, string>) => (binary: string, args: string[]) => {
      if (binary === "codesign") return "Identifier=ai.nova.studio\nCDHash=0123456789abcdef\nSignature=adhoc\n";
      const values: Record<string, string> = {
        CFBundleExecutable: "NOVA",
        CFBundleIdentifier: "ai.nova.studio",
        CFBundleShortVersionString: "2.1.0",
        CFBundleVersion: "210",
        ...overrides,
      };
      return values[String(args[1]).split(":")[1]];
    };
    for (const overrides of [
      { CFBundleIdentifier: "../outside" },
      { CFBundleIdentifier: "missing-separator" },
      { CFBundleShortVersionString: "" },
      { CFBundleVersion: "" },
      { CFBundleShortVersionString: "2.1.0\nInjected" },
      { CFBundleVersion: "210;unexpected" },
    ]) {
      await expect(createMacosReleaseManifest({
        bundleDir: root, commit: "a".repeat(40), runnerArch: "arm64", run: makeRun(overrides),
      })).rejects.toThrow(/identifier, version, or build metadata is missing or invalid/);
    }
  });

});
