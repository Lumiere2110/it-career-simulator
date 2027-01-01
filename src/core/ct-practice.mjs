import { createLesson } from '../virtual/training/lesson.mjs';
import { createDatabase } from '../virtual/db/database.mjs';
import { evaluateSqlTask } from '../virtual/adapter.mjs';

const guidedSql = {
  'cheap-books': ['SELECT title, price FROM books WHERE price <= 3000 ORDER BY price',
    'SELECT title, price FROM books WHERE price < 3000 ORDER BY price'],
  'first-floor': ["SELECT b.title FROM books b JOIN shelves s ON b.shelf_id = s.shelf_id WHERE s.place = '1階'",
    "SELECT b.title FROM books b JOIN shelves s ON b.shelf_id = s.shelf_id WHERE s.place = '2階'"],
  'count-per-shelf': [
    'SELECT s.place, COUNT(b.book_id) AS book_count FROM shelves s LEFT JOIN books b ON s.shelf_id = b.shelf_id GROUP BY s.shelf_id, s.place',
    'SELECT s.place, COUNT(*) AS book_count FROM shelves s LEFT JOIN books b ON s.shelf_id = b.shelf_id GROUP BY s.shelf_id, s.place',
  ],
};

export function createPractice(task, cases, engine) {
  const choices = task.id === 'CT-06' ? guidedSql : {};
  const allowed = new Set([...Object.values(choices).flat(), ...task.lesson.demo.map(item => item.run)]);
  let setup;
  const sql = {
    async reset(text) {
      if (text !== task.lesson.practice.setup.join('\n')) return { code: 'INVALID_INPUT' };
      setup = text;
      return { code: 'OK' };
    },
    async execute(statement) {
      if (typeof statement !== 'string' || !allowed.has(statement) || setup === undefined) return { code: 'INVALID_INPUT' };
      const db = createDatabase(engine);
      try {
        const ready = db.execute(setup);
        return ready.code === 'OK' ? db.execute(statement) : ready;
      } finally { db.close(); }
    },
    async evaluate(check, statement) {
      return typeof statement === 'string' && allowed.has(statement)
        ? { code: 'OK', report: evaluateSqlTask(check, statement, engine) } : { code: 'INVALID_INPUT' };
    },
  };
  const lesson = createLesson({ task, cases, sql });
  return {
    ...lesson,
    options: state => choices[task.lesson.guided[state.step]?.id] ?? [],
    stepId: state => task.lesson.guided[state.step]?.id,
  };
}
