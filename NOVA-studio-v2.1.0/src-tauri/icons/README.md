# NOVA app icons

The source artwork is [`public/logo.png`](../../public/logo.png). The
[`public/logo.svg`](../../public/logo.svg) file is a scalable web wrapper
around the same image, so browser metadata and the app use one brand source.

Regenerate the platform icon set from the repository root:

```sh
python3 scripts/generate-apple-icons.py
```

The script calls the Tauri CLI already installed with the project dependencies.
It does not require Pillow, ImageMagick, or a separately installed icon tool.
The Tauri generator produces the PNG, ICO, ICNS, iOS, and Android icon resources
from the same square artwork. The macOS build helper runs this script before
`tauri build`; the native CI workflow does the same before packaging.

The generated `icon.icns` is the macOS bundle icon referenced by
`src-tauri/tauri.conf.json`. The original source artwork is retained unchanged
in `public/logo.png`.

App Store Connect upload, code signing, and notarization still require a
separately signed release build and have not been performed by this generator.
