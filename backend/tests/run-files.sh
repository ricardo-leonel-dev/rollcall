#!/usr/bin/env bash
# Compiles src/app.ts plus only the test files given as arguments (same tsc
# flags as tests/run.sh) to /tmp/test-build-files and runs their compiled .js
# with node --test. Uses its own outDir so it never clobbers a full-suite run.
set -e
cd "$(dirname "$0")/.."

if [ $# -eq 0 ]; then
  echo "usage: bash tests/run-files.sh <test file> [<test file> ...]" >&2
  exit 2
fi

out=/tmp/test-build-files
rm -rf "$out"

./node_modules/.bin/tsc \
  --module commonjs \
  --target ES2022 \
  --experimentalDecorators \
  --emitDecoratorMetadata \
  --esModuleInterop \
  --strict \
  --skipLibCheck \
  --rootDir . \
  --outDir "$out" \
  src/app.ts \
  "$@"

compiled=()
for file in "$@"; do
  relative="${file#./}"
  compiled+=("$out/${relative%.ts}.js")
done

NODE_ENV=production NODE_PATH="$(pwd)/node_modules" exec node --test --test-concurrency=1 "${compiled[@]}"
