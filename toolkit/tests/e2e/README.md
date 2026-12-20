# Chromium MV3 E2E Test Harness

Runs Playwright + Chromium MV3 end-to-end checks against temporary denied and granted test copies of extension/ (with generated OpenSSL RSA keys and local 127.0.0.1 HTML fixtures) without modifying source files.

## Usage

    python3 toolkit/tests/e2e/run_e2e.py \
      --ext-dir ./extension \
      --out ./baseline_report.json \
      --step baseline

Compares each test result against toolkit/tests/e2e/expected.json for --step, prints MISMATCH lines for any difference, and exits non-zero (1) if any mismatch occurs.
