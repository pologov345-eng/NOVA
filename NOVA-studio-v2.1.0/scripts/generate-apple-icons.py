"""Generate NOVA's platform icons from public/logo.png using the Tauri CLI."""

from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "public" / "logo.png"
ICONS = ROOT / "src-tauri" / "icons"


def main() -> None:
    if not SOURCE.is_file():
        raise SystemExit(f"Missing NOVA logo source: {SOURCE}")

    ICONS.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "pnpm",
            "exec",
            "tauri",
            "icon",
            str(SOURCE),
            "--output",
            str(ICONS),
        ],
        cwd=ROOT,
        check=True,
    )
    print("Generated NOVA platform icons from public/logo.png.")


if __name__ == "__main__":
    main()
