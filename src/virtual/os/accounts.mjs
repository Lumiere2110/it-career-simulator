// 利用者とグループ。正本は実物と同じく /etc/passwd と /etc/group のファイルで、別の一覧は持たない。
const rows = (state, path) => (state.nodes.get(path)?.text ?? '').split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split(':'));

export const readUsers = state => rows(state, '/etc/passwd').filter(row => row.length === 7)
  .map(([name, lock, uid, gid, comment, home, shell]) => ({ name, lock, uid: Number(uid), gid: Number(gid), comment, home, shell }));
export const readGroups = state => rows(state, '/etc/group').filter(row => row.length === 4)
  .map(([name, , gid, members]) => ({ name, gid: Number(gid), members: members ? members.split(',') : [] }));

const save = (state, path, lines) => {
  const old = state.nodes.get(path);
  state.nodes.set(path, { type: 'file', mode: 0o644, uid: 0, gid: 0, ...old, text: lines.join('\n') + '\n', mtime: state.system.clock });
};
export const writeUsers = (state, users) => save(state, '/etc/passwd', users.map(u => [u.name, u.lock, u.uid, u.gid, u.comment, u.home, u.shell].join(':')));
export const writeGroups = (state, groups) => save(state, '/etc/group', groups.map(g => [g.name, 'x', g.gid, g.members.join(',')].join(':')));

// 権限の判定に使う身分。グループの変更は、次のログインから効く（実物と同じ）。
export function identityOf(state, name) {
  const user = readUsers(state).find(item => item.name === name);
  if (!user) return null;
  return { name, uid: user.uid, gid: user.gid, groups: [...new Set([user.gid, ...readGroups(state).filter(group => group.members.includes(name)).map(group => group.gid)])] };
}
export const userName = (state, uid) => readUsers(state).find(user => user.uid === uid)?.name ?? String(uid);
export const groupName = (state, gid) => readGroups(state).find(group => group.gid === gid)?.name ?? String(gid);
