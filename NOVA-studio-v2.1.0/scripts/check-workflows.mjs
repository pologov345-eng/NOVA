import { existsSync, readFileSync, readdirSync } from "node:fs";
import { load } from "js-yaml";

const workflowsDir = new URL("../.github/workflows/", import.meta.url);
const files = readdirSync(workflowsDir).filter((name) => /\.ya?ml$/.test(name));
const failures = [];
let tagReleaseWorkflows = 0;

const rustRefreshSource = readFileSync(
  new URL("../../.github/workflows/nova-rust-dependency-refresh.yml", import.meta.url),
  "utf8",
);
const rustRefresh = load(rustRefreshSource);
const securityWorkflowSource = readFileSync(
  new URL("../../.github/workflows/nova-security-scan.yml", import.meta.url),
  "utf8",
);
const securityWorkflow = load(securityWorkflowSource);
const browserWorkflowSource = readFileSync(
  new URL("../../../.github/workflows/nova-checks.yml", workflowsDir),
  "utf8",
);
const browserWorkflow = load(browserWorkflowSource);
if (
  browserWorkflow.on?.pull_request?.branches?.includes("main") !== true ||
  browserWorkflow.on?.push !== undefined ||
  securityWorkflow.on?.pull_request?.branches?.includes("main") !== true ||
  securityWorkflow.on?.push !== undefined
) {
  failures.push(
    "Browser and security checks must run once on the PR event; duplicate push triggers cancel the same branch concurrency group.",
  );
}
const rustAuditStep = rustRefresh.jobs.verify.steps.find(
  (step) => step.name === "Enforce RustSec audit before publishing lockfile",
);
const securityAuditStep = securityWorkflow.jobs.security.steps.find(
  (step) => step.id === "cargo_audit",
);
const cargoAuditScript = readFileSync(
  new URL("check-cargo-audit.sh", import.meta.url),
  "utf8",
);

const verifySteps = rustRefresh.jobs.verify.steps;
const publishSteps = rustRefresh.jobs.publish.steps;
const rustCheckout = verifySteps.find((step) =>
  step.uses?.startsWith("actions/checkout@"),
);
const lockPublishStep = publishSteps.find(
  (step) => step.name === "Publish verified Cargo.lock update",
);
const cargoExecutionSteps = verifySteps.filter((step) =>
  /\bcargo (?:update|metadata|check|test|install|audit)\b/.test(step.run ?? ""),
);
if (
  !rustRefreshSource.includes(
    "cargo update --manifest-path NOVA-studio-v2.1.0/src-tauri/Cargo.toml -p serde -p serde_core -p serde_derive -p pin-project-lite",
  )
) {
  failures.push(
    "The Rust refresh must explicitly replace known-yanked Serde and pin-project-lite lockfile versions.",
  );
}
if (
  rustAuditStep?.run !== "bash NOVA-studio-v2.1.0/scripts/check-cargo-audit.sh" ||
  securityAuditStep?.run !== "bash NOVA-studio-v2.1.0/scripts/check-cargo-audit.sh" ||
  !cargoAuditScript.includes('cargo audit --file "$lockfile" --target-os macos --target-arch aarch64') ||
  !cargoAuditScript.includes("is yanked in registry") ||
  !cargoAuditScript.includes("unset GITHUB_ENV") ||
  !cargoAuditScript.includes("ACTIONS_RUNTIME_TOKEN")
) {
  failures.push(
    "Both RustSec workflows must use the shared audit guard and reject yanked lockfile packages.",
  );
}
if (!rustRefreshSource.includes('"NOVA-studio-v2.1.0/src-tauri/src/**"')) {
  failures.push(
    "Rust library and module changes must trigger the Linux Rust compile, tests, and RustSec audit.",
  );
}
if (rustRefresh.permissions?.contents !== "read") {
  failures.push(
    "Rust verification must have read-only repository permissions.",
  );
}
if (
  rustCheckout?.with?.ref !== "${{ github.sha }}" ||
  rustCheckout?.with?.["persist-credentials"] !== false
) {
  failures.push(
    "Rust verification must use the exact triggering commit without persisting the GitHub token.",
  );
}
if (
  cargoExecutionSteps.length === 0 ||
  cargoExecutionSteps.some(
    (step) =>
      !step.run.includes("unset GITHUB_ENV") ||
      !step.run.includes("GITHUB_PATH") ||
      !step.run.includes("ACTIONS_RUNTIME_TOKEN") ||
      !step.run.includes("ACTIONS_ID_TOKEN_REQUEST_TOKEN"),
  )
) {
  failures.push(
    "Cargo build and audit processes must not inherit GitHub Actions command-file or runtime tokens.",
  );
}
if (
  rustRefresh.jobs.publish.permissions?.contents !== "write" ||
  publishSteps.some(
    (step) => step !== lockPublishStep && step.env?.GH_TOKEN,
  ) ||
  lockPublishStep?.env?.GH_TOKEN !== "${{ github.token }}" ||
  lockPublishStep?.env?.EXPECTED_MANIFEST_BLOB_SHA !== "${{ needs.verify.outputs.manifest_blob_sha }}" ||
  lockPublishStep?.env?.EXPECTED_LOCKFILE_BLOB_SHA !== "${{ needs.verify.outputs.lockfile_blob_sha }}" ||
  !lockPublishStep?.run?.includes("contents/${manifest_path}?ref=nova/russian-browser-api") ||
  !lockPublishStep?.run?.includes('test "$remote_manifest_sha" = "$EXPECTED_MANIFEST_BLOB_SHA"') ||
  !lockPublishStep?.run?.includes('test "$remote_sha" = "$EXPECTED_LOCKFILE_BLOB_SHA"') ||
  !lockPublishStep?.run?.includes("gh api --method PUT --input") ||
  lockPublishStep?.run?.includes("git push") ||
  verifySteps.some((step) => step.env?.GH_TOKEN)
) {
  failures.push(
    "The GitHub write token must be confined to the final artifact-publishing job after Rust verification.",
  );
}
if (
  !verifySteps.some((step) => step.uses?.startsWith("actions/upload-artifact@")) ||
  !publishSteps.some((step) => step.uses?.startsWith("actions/download-artifact@")) ||
  !lockPublishStep?.run?.includes('test "$actual_sha256" = "$EXPECTED_SHA256"')
) {
  failures.push(
    "Only the verified Cargo.lock artifact with a matching digest may be published.",
  );
}

for (const file of files) {
  const source = readFileSync(new URL(file, workflowsDir), "utf8");
  if (/tags:\s*\n(?:\s+-[^\n]*\n)*\s+-\s*["']?v\*/m.test(source)) {
    tagReleaseWorkflows += 1;
  }
  for (const match of source.matchAll(/^\s*uses:\s*([^\s#]+)(?:\s+#.*)?$/gm)) {
    const action = match[1];
    if (!/@[0-9a-f]{40}$/.test(action)) {
      failures.push(
        `${file}: action is not pinned to a full commit SHA: ${action}`,
      );
    }
  }
}

if (tagReleaseWorkflows !== 1) {
  failures.push(
    `Expected exactly one v* tag release workflow, found ${tagReleaseWorkflows}.`,
  );
}

const release = readFileSync(new URL("release.yml", workflowsDir), "utf8");
const releaseWorkflow = load(release);
const releaseSteps = releaseWorkflow.jobs.release.steps;
const buildStep = releaseSteps.find(
  (step) => step.name === "Build and release",
);
if (!(Number(buildStep?.with?.retryAttempts) >= 2)) {
  failures.push("release.yml must retry transient bundler download failures.");
}
if (
  Object.keys(buildStep?.env ?? {}).some((name) => name.startsWith("APPLE_"))
) {
  failures.push(
    "release.yml must prepare Apple signing variables instead of injecting empty secrets into the build.",
  );
}
const signingStep = releaseSteps.find(
  (step) => step.run === "node scripts/prepare-macos-signing.mjs",
);
if (
  !signingStep ||
  signingStep.if !== "runner.os == 'macOS'" ||
  releaseSteps.indexOf(signingStep) > releaseSteps.indexOf(buildStep)
) {
  failures.push("release.yml must prepare macOS signing before building.");
}
const toolsCache = releaseSteps.find((step) =>
  step.uses?.startsWith("actions/cache@"),
);
const releaseCacheIntentionallyDisabled =
  /release bundler cache intentionally disabled to prevent cache poisoning/i.test(
    release,
  );
if (releaseCacheIntentionallyDisabled) {
  if (toolsCache) {
    failures.push(
      "release.yml must not re-enable the shared bundler cache without a reviewed isolation strategy.",
    );
  }
} else if (
  !["~/.cache/tauri", "~/AppData/Local/tauri"].every((path) =>
    toolsCache?.with?.path?.includes(path),
  ) ||
  releaseSteps.indexOf(toolsCache) > releaseSteps.indexOf(buildStep)
) {
  failures.push(
    "release.yml must restore Linux and Windows bundler tool caches or explicitly disable them for security.",
  );
}
const releaseNodeSetupSteps = releaseSteps.filter((step) =>
  step.uses?.startsWith("actions/setup-node@"),
);
if (releaseNodeSetupSteps.some((step) => step.with?.cache !== "")) {
  failures.push(
    "release.yml must explicitly disable setup-node package caching in the tag-only release job.",
  );
}
if (!/\brelease:\s*\n\s+needs:\s+quality\b/.test(release)) {
  failures.push(
    "release.yml must require the quality job before publishing assets.",
  );
}
if (!/releaseDraft:\s*true/.test(release)) {
  failures.push("release.yml must create a draft release.");
}
const extractReleaseNotesStep = release.indexOf(
  "- name: Extract release notes",
);
const buildAndReleaseStep = release.indexOf("- name: Build and release");
if (
  extractReleaseNotesStep === -1 ||
  buildAndReleaseStep === -1 ||
  extractReleaseNotesStep > buildAndReleaseStep
) {
  failures.push(
    "release.yml must extract release notes before building the release.",
  );
}
if (!/^\s+id:\s*release-notes\s*$/m.test(release)) {
  failures.push("release.yml release-note extraction step must keep its id.");
}
if (!/^\s+RELEASE_TAG:\s*\$\{\{\s*github\.ref_name\s*\}\}\s*$/m.test(release)) {
  failures.push("release.yml must derive release notes from github.ref_name.");
}
if (!/^\s+run:\s*node scripts\/extract-release-notes\.mjs\s*$/m.test(release)) {
  failures.push("release.yml must run the checked-in release-note extractor.");
}
if (
  !/^\s+releaseBody:\s*\$\{\{\s*steps\.release-notes\.outputs\.body\s*\}\}\s*$/m.test(
    release,
  )
) {
  failures.push(
    "release.yml must use the extracted CHANGELOG section as its release body.",
  );
}
if (/See CHANGELOG\.md and the attached desktop installers\./.test(release)) {
  failures.push("release.yml must not publish the legacy placeholder body.");
}
for (const file of [
  "../../scripts/extract-release-notes.mjs",
  "../../scripts/extract-release-notes.test.mjs",
]) {
  if (!existsSync(new URL(file, workflowsDir))) {
    failures.push(`Required release-note contract file is missing: ${file}`);
  }
}
if (existsSync(new URL("changelog.yml", workflowsDir))) {
  failures.push(
    "The legacy duplicate changelog release workflow must be removed.",
  );
}

for (const file of ["release-ios.yml", "release-android.yml"]) {
  const source = readFileSync(new URL(file, workflowsDir), "utf8");
  if (
    !/^on:\s*\n\s+workflow_dispatch:\s*$/m.test(source) ||
    /\btags:\s*$/m.test(source)
  ) {
    failures.push(`${file} must remain manual-only and experimental.`);
  }
}

const appPackage = JSON.parse(readFileSync(new URL("../../package.json", workflowsDir), "utf8"));
if (!appPackage.scripts?.["release:manifest:test"] || !appPackage.scripts?.["workflow:check"]?.includes("release:manifest:test")) {
  failures.push("package.json workflow:check must execute the native release manifest tests.");
}

const manifestGenerator = readFileSync(
  new URL("../../scripts/generate-macos-release-manifest.mjs", workflowsDir),
  "utf8",
);
for (const signatureType of ["ad-hoc", "Developer ID", "Apple Development", "Apple Distribution", "other-signed", "unknown"]) {
  if (!manifestGenerator.includes(`"${signatureType}"`)) {
    failures.push(`macOS release manifest must classify signing type: ${signatureType}.`);
  }
}
if (!manifestGenerator.includes("/^Developer ID Application:/")) {
  failures.push("macOS app manifest must only label Developer ID Application certificates as Developer ID.");
}
if (
  !manifestGenerator.includes('const bundleStat = lstatSync(bundleDir)') ||
  !manifestGenerator.includes('!bundleStat.isDirectory() || bundleStat.isSymbolicLink()') ||
  !manifestGenerator.includes('files.filter((path) => path.endsWith(".app/Contents/Info.plist"))') ||
  !manifestGenerator.includes('files.filter((path) => path.endsWith(".dmg"))') ||
  !manifestGenerator.includes('appPaths.length !== 1 || dmgPaths.length !== 1') ||
  !manifestGenerator.includes('/^[A-Za-z0-9._-]+$/.test(executableName)') ||
  !manifestGenerator.includes('executableName.includes("/")') ||
  !manifestGenerator.includes('!lstatSync(executable).isFile()') ||
  !manifestGenerator.includes('(lstatSync(executable).mode & 0o111) === 0') ||
  !manifestGenerator.includes('!plistStat.isFile()') ||
  !manifestGenerator.includes('!contentsStat.isDirectory() || contentsStat.isSymbolicLink()') ||
  !manifestGenerator.includes('!macosStat.isDirectory() || macosStat.isSymbolicLink()') ||
  !manifestGenerator.includes('!dmgStat.isFile()') ||
  !manifestGenerator.includes('!isWithin(realpathSync(app), realpathSync(plist))') ||
  !manifestGenerator.includes('!isWithin(bundleRoot, realpathSync(dmgPath))') ||
  !manifestGenerator.includes('!isWithin(realpathSync(app), realpathSync(executable))')
) {
  failures.push("macOS release manifest must reject unsafe names, symlinked inputs and executables escaping the app bundle before hashing.");
}
if (!manifestGenerator.includes("for await (const chunk of createReadStream(path))") || !manifestGenerator.includes("sizeBytes: statSync(dmgPath).size")) {
  failures.push("macOS release manifest must hash large artifacts incrementally without loading the complete DMG into memory.");
}
const signingPreflight = readFileSync(new URL("../../scripts/prepare-macos-signing.mjs", workflowsDir), "utf8");
if (
  !signingPreflight.includes("requireDeveloperId") ||
  !signingPreflight.includes("!/^Developer ID Application:/.test(certificateCommonName)") ||
  !signingPreflight.includes('"-clcerts"') ||
  !signingPreflight.includes("The .p12 private key does not match its leaf signing certificate.") ||
  !signingPreflight.includes("APPLE_SIGNING_IDENTITY does not match the leaf certificate common name.") ||
  !signingPreflight.includes("APPLE_TEAM_ID does not match the Developer ID certificate team.") ||
  !signingPreflight.includes("certificateCommonName.match(/\\(([^()]+)\\)$/)") ||
  !signingPreflight.includes('certificateSubject.stdout.match(/CN=([^,\\n]+)/)?.[1]') ||
  !signingPreflight.includes("Buffer.from(privatePublicKey.stdout).equals(Buffer.from(parsedCertificateKey.stdout))") ||
  signingPreflight.includes('encoding: "buffer"') ||
  !signingPreflight.includes('input: privateKey, stdio: ["pipe", "pipe", "ignore"]') ||
  !signingPreflight.includes('input: certificatePublicKey.stdout, stdio: ["pipe", "pipe", "ignore"]')
) {
  failures.push("macOS notarization preflight must inspect the PKCS#12 leaf certificate, match its private key, and require Developer ID Application.");
}

const rootWorkflowsDir = new URL("../../../.github/workflows/", workflowsDir);
for (const file of readdirSync(rootWorkflowsDir).filter((name) => /\.ya?ml$/.test(name))) {
  const source = readFileSync(new URL(file, rootWorkflowsDir), "utf8");
  for (const match of source.matchAll(/^\s*uses:\s*([^\s#]+)(?:\s+#.*)?$/gm)) {
    if (!/@[0-9a-f]{40}$/.test(match[1])) {
      failures.push(file + ": action is not pinned to a full commit SHA: " + match[1]);
    }
  }
}
const native = readFileSync(new URL("../../../.github/workflows/nova-native-checks.yml", workflowsDir), "utf8");
const macosArtifactVerifier = readFileSync(
  new URL("../../scripts/verify-macos-artifacts.sh", workflowsDir),
  "utf8",
);
if (
  !macosArtifactVerifier.includes('if [[ ! -d "$BUNDLE_DIR" || -L "$BUNDLE_DIR" ]]') ||
  !macosArtifactVerifier.includes('BUNDLE_REALPATH="$(cd "$BUNDLE_DIR" && pwd -P)"') ||
  !macosArtifactVerifier.includes('App bundle identifier, version, or build metadata is missing or invalid') ||
  !macosArtifactVerifier.includes('bundle_identifier="$(/usr/libexec/PlistBuddy -c \'Print :CFBundleIdentifier\' "$info_plist")"') ||
  !macosArtifactVerifier.includes('! "$bundle_identifier" =~') ||
  !macosArtifactVerifier.includes('hdiutil attach -quiet -nobrowse -readonly') ||
  !macosArtifactVerifier.includes('The executable inside the DMG differs') ||
  !macosArtifactVerifier.includes('DMG app identity or version metadata differs from the validated build') ||
  !macosArtifactVerifier.includes('Print :CFBundleShortVersionString') ||
  !macosArtifactVerifier.includes('Print :CFBundleVersion') ||
  !macosArtifactVerifier.includes('DMG_EXECUTABLE') ||
  !macosArtifactVerifier.includes('codesign --verify --deep --strict --verbose=2 "$DMG_APP_PATH"') ||
  !macosArtifactVerifier.includes('APP_COUNT="$(printf') ||
  !macosArtifactVerifier.includes('DMG_COUNT="$(printf') ||
  !macosArtifactVerifier.includes('DMG_APP_COUNT="$(printf') ||
  !macosArtifactVerifier.includes('! -L "$info_plist"') ||
  !macosArtifactVerifier.includes('! -L "$executable_path"') ||
  !macosArtifactVerifier.includes('Unsafe CFBundleExecutable name') ||
  !macosArtifactVerifier.includes('signature_identity()') ||
  !macosArtifactVerifier.includes('BUILT_SIGNATURE') ||
  !macosArtifactVerifier.includes('The app inside the DMG has a different or unverifiable code-signing identity') ||
  !macosArtifactVerifier.includes('NOTARIZATION_CONFIGURED=0') ||
  !macosArtifactVerifier.includes('Notarization credentials are incomplete') ||
  !macosArtifactVerifier.includes('Authority=Developer ID Application:') ||
  !macosArtifactVerifier.includes('xcrun stapler validate "$APP_PATH"') ||
  !macosArtifactVerifier.includes('xcrun stapler validate "$DMG_APP_PATH"') ||
  !macosArtifactVerifier.includes('xcrun stapler validate "$DMG_PATH"') ||
  !manifestGenerator.includes('signatureIdentifier !== bundleIdentifier') ||
  !manifestGenerator.includes('!codeDirectoryHash') ||
  !manifestGenerator.includes('codeSignatureIdentifier: signatureIdentifier') ||
  !manifestGenerator.includes('const version = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", plist]);') ||
  !manifestGenerator.includes('const build = run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleVersion", plist]);') ||
  !manifestGenerator.includes('The app bundle identifier, version, or build metadata is missing or invalid.') ||
  !manifestGenerator.includes('test(version)') ||
  !manifestGenerator.includes('test(build)') ||
  !macosArtifactVerifier.includes('&& -x "$executable_path"')
) {
  failures.push("macOS artifact verification must require unique app/DMG inputs, reject symlinked bundle contents, and compare the mounted DMG executable to the validated build.");
}
if (!native.includes("bash -n scripts/verify-macos-artifacts.sh")) {
  failures.push("Native workflow must syntax-check the macOS artifact verifier before running it.");
}
const verifyArtifactsStep = native.indexOf("bash scripts/verify-macos-artifacts.sh");
const manifestStep = native.indexOf("node scripts/generate-macos-release-manifest.mjs");
const uploadStep = native.indexOf("actions/upload-artifact@");
if (verifyArtifactsStep < 0 || manifestStep <= verifyArtifactsStep || uploadStep <= manifestStep) {
  failures.push("Native artifact verification and provenance manifest must both run before artifact upload.");
}
if (!native.includes("node scripts/generate-macos-release-manifest.mjs")) {
  failures.push("nova-native-checks.yml must generate a verifiable release manifest before upload.");
}
if (!native.includes("ref: ${{ github.sha }}")) {
  failures.push("nova-native-checks.yml must build the exact triggering commit SHA.");
}
for (const required of [
  "scripts/generate-macos-release-manifest.mjs",
  "scripts/generate-macos-release-manifest.test.ts",
]) {
  if (!existsSync(new URL(`../../${required}`, workflowsDir))) {
    failures.push(`Native release manifest contract file is missing: ${required}`);
  }
}

const license = readFileSync(new URL("../../LICENSE", workflowsDir), "utf8");
const readme = readFileSync(new URL("../../README.md", workflowsDir), "utf8");
const readmeZh = readFileSync(
  new URL("../../README.zh-CN.md", workflowsDir),
  "utf8",
);
if (!license.startsWith("GNU GENERAL PUBLIC LICENSE")) {
  failures.push("LICENSE must contain the declared GPLv3 license text.");
}
if (/license-MIT/i.test(readme) || /license-MIT/i.test(readmeZh)) {
  failures.push("README license badges must match GPLv3.");
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`workflow: ${failure}`);
  process.exit(1);
}

console.log("Workflow, release, and license checks passed.");
