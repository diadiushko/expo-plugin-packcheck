# expo-plugin-packcheck

Check an Expo config plugin **as npm would publish it**. The command reads npm's pack file list and follows literal local imports from `app.plugin.js` (or `package.json` `main` for a standalone plugin). It fails when an entry or imported file is absent from the package.

Expo documents both the [plugin entry convention](https://docs.expo.dev/config-plugins/development-for-libraries/) and [config debugging commands](https://docs.expo.dev/config-plugins/development-and-debugging/). This check focuses on what is actually included in the npm package before release.

## Use

Run after your plugin build and before `npm publish`:

```sh
npx expo-plugin-packcheck .
```

Or add it to your package's release check:

```json
{
  "scripts": {
    "check:plugin-package": "expo-plugin-packcheck ."
  },
  "devDependencies": {
    "expo-plugin-packcheck": "^1.0.1"
  }
}
```

For CI, `--json` prints a structured result and exits with code 1 when errors are found:

```sh
expo-plugin-packcheck . --json
```

Node API:

```js
const { checkPackage } = require('expo-plugin-packcheck');
const result = checkPackage('/path/to/plugin');
if (result.errors.length) process.exitCode = 1;
```

## What it checks

- The npm pack list includes `app.plugin.js`, or the `main` entry when there is no `app.plugin.js`.
- Literal relative `require`, `import`, and `export ... from` targets reachable from that entry are included in the pack list.
- Files referenced through extensionless paths resolve using common Node file and `index` extensions.
- A missing import inside `try/catch` is reported as a warning, since the plugin may deliberately use a fallback path.

The check uses `npm pack --dry-run --json --ignore-scripts`. Run your build first: lifecycle scripts are deliberately skipped so they cannot hide missing release artifacts. It does not execute plugin code, inspect dynamic imports with computed paths, validate native mods, or replace `npx expo config --type prebuild` and a real example app build. It cannot detect files removed or generated during a consumer's install or EAS build. The import scan is a static source check; unusual syntax and guarded fallbacks may need an additional app level test.

## Develop

Requires Node 18 or newer and npm.

```sh
npm test
npm run smoke
```

The smoke check packs this project, installs that tarball in a temporary consumer, and runs its public API and CLI.

## License

MIT
