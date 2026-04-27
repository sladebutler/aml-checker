import fs from 'fs';
import path from 'path';

const skillPath = path.resolve(__dirname, '../skills/aml-checker.md');

if (!fs.existsSync(skillPath)) {
  throw new Error(
    `aml-checker.md not found at ${skillPath}. Place the skill file before starting the service.`
  );
}

export const systemPrompt: string = fs.readFileSync(skillPath, 'utf-8');
