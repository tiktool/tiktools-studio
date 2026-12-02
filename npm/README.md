# tiktools-studio

Install TikTools Studio, the desktop app for TikTok Live creators: AI, Lights, Videos, Powers and FX in one place.

```
npx tiktools-studio
```

That is all. The launcher downloads the latest installer for your computer, checks it against the published checksums, and opens it.

- Windows: runs the installer.
- Mac: opens the disk image. Drag TikTools Studio into Applications.

Needs Node.js 18 or newer. Linux is not supported.

## Options

| Option | What it does |
|---|---|
| `--download-only` | Download and check the installer, print where it is saved, do not open it |
| `--help` | Show help |
| `--version` | Show the launcher version |

## Safety

Every download is checked against the `SHA256SUMS` file published with the release. If the check fails, the file is deleted and nothing runs. Downloads use HTTPS only.

## Testing against another release

Set `TIKTOOLS_STUDIO_BASE_URL` to a folder that holds the installer files and `SHA256SUMS` (HTTPS, or plain HTTP on localhost only).

## Links

- Website: https://tiktool.github.io/tiktools-studio/
- Issues: https://github.com/tiktool/tiktools-studio/issues

## License

The launcher script is MIT licensed. TikTools Studio itself is proprietary software of TikTool. See [LICENSE](LICENSE).
