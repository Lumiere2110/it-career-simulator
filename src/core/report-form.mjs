// 選んで書く報告書・確認書。自由な文章は採点できないので、選択肢から組み立てる。
//   fields: { id, label, type: 'one' | 'many', options: [[値, 表示]], right: 正しい値（one はどれか1つ）, need・avoid: many で要る値・入れてはいけない値, feedback }
// need にも avoid にもない選択肢は、入れても入れなくてもよい（推奨事項を、不合格の理由にしない）。
export function createReportForm({ fields }) {
  const known = new Map(fields.map(field => [field.id, new Set(field.options.map(([value]) => value))]));
  function read(text) {
    let value;
    try { value = JSON.parse(text); } catch { return null; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return Object.entries(value).every(([id, answer]) => known.has(id) && (Array.isArray(answer) ? answer : [answer]).every(item => known.get(id).has(item))) ? value : null;
  }
  return {
    fields, read,
    evaluate(text) {
      const value = read(text);
      if (!value) return { passed: false, code: 'INVALID_RULE', cases: [], hiddenFailures: 0, comments: ['選択肢から選び直してください。'] };
      const results = fields.map(field => {
        const answer = value[field.id];
        if (answer === undefined || answer.length === 0) return { id: field.label, passed: false, feedback: `「${field.label}」がまだ選ばれていません。` };
        const passed = field.type === 'one' ? field.right.includes(answer)
          : Array.isArray(answer) && field.need.every(item => answer.includes(item)) && !(field.avoid ?? []).some(item => answer.includes(item));
        return { id: field.label, passed, feedback: field.feedback };
      });
      const failed = results.filter(item => !item.passed);
      return { passed: !failed.length, code: 'EVALUATED', hiddenFailures: 0, cases: results.map(({ id, passed }) => ({ id, passed })), comments: failed.map(item => item.feedback) };
    },
  };
}
