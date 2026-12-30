# Contributing

Use Node 22.12 or newer. Run `npm ci` and `npm run check`. Never add a cluster write or an arbitrary kubectl argument path.

Dependabot opens weekly grouped updates. Patch and minor updates merge themselves once required checks are green; majors wait for the maintainer, `@toon-format/toon` stays on 2.x, and `@types/node` stays on the 22 line, the lowest Node version the project supports. A scheduled workflow merges the release-please pull request on the first Monday of each month; run "Release merge" by hand from `main` for an urgent fix, with the dry-run input cleared so it merges instead of only inspecting. From any other ref it does nothing.

The release App key is kept in the `trusted-main-automation` Environment, which admits only `main`. Only the job that opens releases and the job that requests a real merge use it, each to mint a short-lived token for this repository. A dry run uses no App key.
