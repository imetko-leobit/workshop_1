// Stop hook: if code was edited after the last retro run, don't let the agent finish yet.
const fs = require('fs');

const CODE = /\/(LeoHR\.Server|LeoHR\.Server\.IntegrationTests|leohr\.client|e2e)\/(?!.*\.md$)/;

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (input.stop_hook_active) process.exit(0); // already reminded once

  let lastEdit = -1;
  let lastRetro = -1;
  let position = 0;

  for (const line of fs.readFileSync(input.transcript_path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const content = JSON.parse(line).message?.content;
    if (!Array.isArray(content)) continue;

    for (const block of content) {
      position++;
      if (block.type !== 'tool_use') continue;
      const path = (block.input?.file_path ?? '').replaceAll('\\', '/');
      if (['Edit', 'Write'].includes(block.name) && CODE.test(path)) lastEdit = position;
      if (block.name === 'Skill' && block.input?.skill === 'retro') lastRetro = position;
    }
  }

  if (lastEdit > lastRetro) {
    console.log(JSON.stringify({
      decision: 'block',
      reason: 'Code changed since the last retro. If the task is done, run the `retro` skill now. '
        + 'If you are still waiting for the user, say so and stop.',
    }));
  }
} catch (error) {
  console.error(`require-retro hook skipped: ${error.message}`); // never trap the session
}
