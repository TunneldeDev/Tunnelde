# Brand assets

The source PNG contains the folder, terminal prompt and tunnel on a dark
background. The desktop mark keeps a narrow dark rim for light surfaces.
The macOS menu bar uses the bright strokes as a tintable alpha mask.

| Asset                                         | Consumer                                   |
| --------------------------------------------- | ------------------------------------------ |
| `tunnelde-source.png`                         | Original artwork                           |
| `tunnelde-mark-1024.png`                      | Transparent desktop master                 |
| `mark-256.png`                                | Renderer logo and native 256px bundle icon |
| `favicon.png`                                 | Vite-processed HTML favicon                |
| `32x32.png`                                   | Native bundle icon and Windows/Linux tray  |
| `128x128.png`, `icon.ico`, `icon.icns`        | Platform bundle/installer icons            |
| `trayTemplate.png`, `trayTemplate@2x.png`     | macOS monochrome tray variants             |
| `installerHeader.bmp`, `installerSidebar.bmp` | Windows NSIS artwork                       |

Renderer components import `src/lib/brand.ts`. Vite emits the referenced assets
with hashed filenames. Rust embeds the tray image and Tauri references bundle
assets directly.

From the repository root, use Pillow and NumPy
to regenerate the assets and write previews to the ignored `.tmp/brand` directory.

```sh
python scripts/brand/matte_icon.py
```

Run `node scripts/brand/verify-brand.mjs` to verify committed image formats
and dimensions without extra dependencies.
