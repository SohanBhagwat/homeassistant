# Verify release distribution

From the matching release checkout, install dependencies and run `bun run build`, then:

```sh
node tools/release/verify.mjs VERSION STABLE_VERSION
```

For example, `node tools/release/verify.mjs 1.5.0-beta.7 1.4.1` checks the beta without moving stable `latest`. VERSION defaults to package.json; pass the previously observed stable version explicitly for a beta.

The verifier downloads the GitHub/HACS asset, npm tarball and versioned jsDelivr file. It checks release status, npm tarball integrity, packaged version, dist-tags and identical bundle SHA-256 values. Metadata/asset propagation is retried for about twelve minutes; mismatched bytes or tags fail immediately. Results and downloaded evidence go under ignored `artifacts/release-VERSION/`.

Requires Node 24+ and `tar`. It performs public reads only and never republishes a version.
