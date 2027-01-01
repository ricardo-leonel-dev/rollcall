import test from 'node:test';
import fs from 'node:fs';

// The tests of the fast suite release this file by creating the file named in
// FAST_SUITE_RELEASE_FILE, or interrupt the run. The wait ends on its own
// after 30 s so a forgotten release cannot hold the suite for ever.
test('waits until the fast suite releases or interrupts it', async () => {
  const release = process.env.FAST_SUITE_RELEASE_FILE;
  const deadline = Date.now() + 30_000;
  while (release && !fs.existsSync(release) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
