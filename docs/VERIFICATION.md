# Engineering Verification & Independent Audit Guide (`v4.2.0`)

## Reproducible Verification (4 Commands)
```bash
npm test
node toolkit/build-release.js
python3 toolkit/tests/e2e/run_e2e.py --ext-dir extension --step final
sha256sum dist/semantic-context-harvester-v4.2.0.zip
```

## Verified Release Baseline (`v4.2.0`)
- **Unit & Contract Tests (`node --test`):** `41 / 41` passing (`0` failed, `0` skipped).
- **Playwright Chromium E2E Harness (`run_e2e.py`):** `14 PASS / 0 FAIL`, `0` mismatches, `manifest_clean: true`.
- **Deterministic Runtime-Only Release ZIP:** `semantic-context-harvester-v4.2.0.zip` (`sha256 = 8c8f5a167a54ae7bd298738c621bc9e5370431479e6463e698cde95b57b8b73e`, bit-for-bit identical across local and GitHub Actions CI).
- **Zero Production Dependencies:** Extension runtime and `toolkit/dedupe.js` / `toolkit/build-release.js` require zero external npm packages.
