// 長期プロジェクトの一覧。ID は暫定で、正式な ID と PJ-01〜03 への接続は Codex が決める。
//   const projects = createProjects(DEFINITIONS, { engine, system: linux });
import { DATABASE_PROJECTS } from './database.mjs';
import { OPERATIONS_PROJECTS } from './operations.mjs';

export const DEFINITIONS = [...DATABASE_PROJECTS, ...OPERATIONS_PROJECTS];
