import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { VISUAL_DOMAIN_IDS, validateVisualLesson } from '../../src/ui/visual-learning/schema.mjs';
import { createVisualLessonSession } from '../../src/ui/visual-learning/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const lessonsDir = path.resolve(__dirname, '../../assets/ui/visual-lessons');

test('Task 6: 6分野すべての外部JSON視覚教材がマニフェストから読み込めスキーマ検証を通過する', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(lessonsDir, 'index.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.ok(Array.isArray(manifest.lessons) && manifest.lessons.length >= 6);

  const coveredDomains = new Set();
  for (const file of manifest.lessons) {
    const raw = JSON.parse(fs.readFileSync(path.join(lessonsDir, file), 'utf8'));
    const res = validateVisualLesson(raw);
    assert.equal(res.valid, true, `${file} failed validation: ${res.errors.join(', ')}`);
    coveredDomains.add(raw.domain);

    // ステップ解説・結果予測・自由実験・確認問題・リセットの一連動作
    const session = createVisualLessonSession(raw);
    const s0 = session.getSnapshot();
    assert.equal(s0.mode, 'guided');
    assert.equal(s0.stepIndex, 0);

    // 結果予測
    if (raw.prediction) {
      const pred = session.submitPrediction(raw.prediction.correctOptionId);
      assert.equal(pred.prediction.revealed, true);
      assert.equal(pred.prediction.isCorrect, true);
    }

    // ステップ送り・戻る
    if (raw.steps.length > 1) {
      assert.equal(session.nextStep().stepIndex, 1);
      assert.equal(session.prevStep().stepIndex, 0);
    }

    // 自由実験パラメーター変更
    for (const p of raw.parameters || []) {
      const nextVal = p.type === 'boolean' ? !p.default : p.type === 'select' ? p.options.at(-1) : (p.max ?? 10);
      const exp = session.setParam(p.key, nextVal);
      assert.equal(exp.mode, 'experiment');
    }

    // 確認問題
    for (const q of raw.checkQuestions || []) {
      const chk = session.answerCheck(q.id, q.correctOptionId);
      assert.equal(chk.checkStatus.find(c => c.id === q.id).isCorrect, true);
    }
    assert.equal(session.getSnapshot().allChecksCorrect, true);

    // リセット
    const resetSnap = session.reset();
    assert.equal(resetSnap.stepIndex, 0);
    assert.equal(resetSnap.mode, 'guided');
    assert.equal(resetSnap.allChecksCorrect, false);
  }

  for (const dom of VISUAL_DOMAIN_IDS) {
    assert.ok(coveredDomains.has(dom), `Missing external visual lesson for domain: ${dom}`);
  }
});

test('Task 6: 不正な視覚教材JSONを安全に拒否する', () => {
  assert.equal(validateVisualLesson(null).valid, false);
  assert.equal(validateVisualLesson({ schemaVersion: 99, id: 'x', domain: 'unknown' }).valid, false);
  assert.throws(() => createVisualLessonSession({ schemaVersion: 1, id: 'bad', domain: 'network' }), /INVALID_VISUAL_LESSON/);
});
